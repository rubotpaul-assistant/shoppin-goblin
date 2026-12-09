import { createServer, type RequestListener, type Server } from "node:http";

import { afterEach, describe, expect, it, vi } from "vitest";

import { LinkRetrievalError } from "../../src/application/link-metadata";
import {
  LINK_RETRIEVAL_TIMEOUT_MS,
  MAX_LINK_BODY_BYTES,
  NodeLinkHttpTransport,
  SecureLinkMetadataRetriever,
  type LinkHttpRequest,
  type LinkHttpResponse,
  type LinkHttpTransport,
} from "../../src/infrastructure/secure-link-metadata-retriever";

const openServers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    openServers.splice(0).map(
      (server) =>
        new Promise<void>((resolve, reject) => {
          server.close((error) => {
            if (error === undefined) resolve();
            else reject(error);
          });
        }),
    ),
  );
});

describe("secure link metadata retriever", () => {
  it("extracts bounded metadata after validating the destination", async () => {
    const transport = new ScriptedTransport([
      htmlResponse(`
        <html>
          <head>
            <title>Ignored title</title>
            <meta content="Trail &amp; Road" property="og:title">
            <meta name="description" content="  Useful   shoes  ">
            <meta property="og:image" content="/shoe.jpg?utm_source=page">
          </head>
        </html>
      `),
    ]);
    const resolver = vi.fn(() =>
      Promise.resolve([{ address: "93.184.216.34", family: 4 as const }]),
    );
    const retriever = new SecureLinkMetadataRetriever({ resolver, transport });

    await expect(
      retriever.retrieve("https://MERCHANT.test:443/item#reviews"),
    ).resolves.toEqual({
      title: "Trail & Road",
      description: "Useful shoes",
      imageUrl: "https://merchant.test/shoe.jpg",
      finalUrl: "https://merchant.test/item",
    });
    expect(resolver).toHaveBeenCalledWith("merchant.test");
    expect(transport.requests[0]?.maxBodyBytes).toBe(MAX_LINK_BODY_BYTES);
    expect(typeof transport.requests[0]?.timeoutMs).toBe("number");
    expect(transport.requests[0]?.timeoutMs).toBeLessThanOrEqual(
      LINK_RETRIEVAL_TIMEOUT_MS,
    );
  });

  it("validates a private redirect destination before requesting it", async () => {
    const transport = new ScriptedTransport([
      redirectResponse("http://127.0.0.1/admin"),
    ]);
    const retriever = new SecureLinkMetadataRetriever({
      resolver: () =>
        Promise.resolve([{ address: "93.184.216.34", family: 4 }]),
      transport,
    });

    await expect(
      retriever.retrieve("https://merchant.test/item"),
    ).rejects.toMatchObject({ code: "BLOCKED_ADDRESS" });
    expect(transport.requests).toHaveLength(1);
  });

  it("follows at most three redirects", async () => {
    const transport = new ScriptedTransport([
      redirectResponse("/one"),
      redirectResponse("/two"),
      redirectResponse("/three"),
      redirectResponse("/four"),
    ]);
    const retriever = new SecureLinkMetadataRetriever({
      resolver: () =>
        Promise.resolve([{ address: "93.184.216.34", family: 4 }]),
      transport,
    });

    await expect(
      retriever.retrieve("https://merchant.test/start"),
    ).rejects.toMatchObject({ code: "TOO_MANY_REDIRECTS" });
    expect(transport.requests).toHaveLength(4);
  });

  it.each([
    { response: redirectResponse(null), code: "INVALID_REDIRECT" },
    {
      response: { ...htmlResponse(""), statusCode: 503 },
      code: "RESPONSE_STATUS",
    },
    {
      response: { ...htmlResponse("plain"), contentType: "text/plain" },
      code: "INVALID_CONTENT",
    },
  ])("reports honest retrieval failure $code", async ({ response, code }) => {
    const retriever = new SecureLinkMetadataRetriever({
      resolver: () =>
        Promise.resolve([{ address: "93.184.216.34", family: 4 }]),
      transport: new ScriptedTransport([response]),
    });

    await expect(
      retriever.retrieve("https://merchant.test/item"),
    ).rejects.toMatchObject({ code });
  });
});

describe("node link HTTP transport", () => {
  it("rejects a declared body over 2 MiB before reading it", async () => {
    const { port } = await listen((_, response) => {
      response.writeHead(200, {
        "content-length": String(MAX_LINK_BODY_BYTES + 1),
        "content-type": "text/html",
      });
      response.end();
    });

    await expect(requestFixture(port)).rejects.toMatchObject({
      code: "BODY_TOO_LARGE",
    });
  });

  it("enforces the actual streamed body limit", async () => {
    const { port } = await listen((_, response) => {
      response.writeHead(200, { "content-type": "text/html" });
      response.end(Buffer.alloc(MAX_LINK_BODY_BYTES + 1, 97));
    });

    await expect(requestFixture(port)).rejects.toMatchObject({
      code: "BODY_TOO_LARGE",
    });
  });

  it("enforces the supplied request deadline", async () => {
    const { port } = await listen(() => {
      // Intentionally leave the controlled fixture response pending.
    });

    await expect(requestFixture(port, 25)).rejects.toMatchObject({
      code: "TIMEOUT",
    });
  });
});

class ScriptedTransport implements LinkHttpTransport {
  public readonly requests: LinkHttpRequest[] = [];

  public constructor(private readonly responses: LinkHttpResponse[]) {}

  public request(input: LinkHttpRequest): Promise<LinkHttpResponse> {
    this.requests.push(input);
    const response = this.responses.shift();
    if (response === undefined) {
      return Promise.reject(
        new LinkRetrievalError(
          "NETWORK_FAILURE",
          "The test transport has no scripted response",
        ),
      );
    }
    return Promise.resolve(response);
  }
}

function htmlResponse(html: string): LinkHttpResponse {
  return {
    statusCode: 200,
    location: null,
    contentType: "text/html; charset=utf-8",
    body: Buffer.from(html),
  };
}

function redirectResponse(location: string | null): LinkHttpResponse {
  return {
    statusCode: 302,
    location,
    contentType: null,
    body: new Uint8Array(),
  };
}

async function listen(handler: RequestListener): Promise<{ port: number }> {
  const server = createServer(handler);
  openServers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Controlled HTTP fixture did not bind to a TCP port");
  }
  return { port: address.port };
}

async function requestFixture(
  port: number,
  timeoutMs = 1_000,
): Promise<LinkHttpResponse> {
  return new NodeLinkHttpTransport().request({
    url: new URL(`http://fixture.test:${port}/product`),
    pinnedAddress: { address: "127.0.0.1", family: 4 },
    timeoutMs,
    maxBodyBytes: MAX_LINK_BODY_BYTES,
  });
}
