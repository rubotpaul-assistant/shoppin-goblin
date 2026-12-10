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
  it("can be constructed with production dependencies", () => {
    expect(new SecureLinkMetadataRetriever()).toBeInstanceOf(
      SecureLinkMetadataRetriever,
    );
  });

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
    {
      response: { ...htmlResponse("plain"), contentType: null },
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

  it("preserves typed resolver and transport failures", async () => {
    const typedFailure = new LinkRetrievalError(
      "TIMEOUT",
      "Controlled typed failure",
    );
    const resolverFailure = new SecureLinkMetadataRetriever({
      resolver: () => Promise.reject(typedFailure),
      transport: new ScriptedTransport([]),
    });
    await expect(
      resolverFailure.retrieve("https://merchant.test/item"),
    ).rejects.toBe(typedFailure);

    const transportFailure = new SecureLinkMetadataRetriever({
      resolver: publicResolver,
      transport: { request: async () => Promise.reject(typedFailure) },
    });
    await expect(
      transportFailure.retrieve("https://merchant.test/item"),
    ).rejects.toBe(typedFailure);
  });

  it("converts unexpected resolver and transport failures honestly", async () => {
    const resolverFailure = new SecureLinkMetadataRetriever({
      resolver: async () => Promise.reject(new Error("DNS internals")),
      transport: new ScriptedTransport([]),
    });
    await expect(
      resolverFailure.retrieve("https://merchant.test/item"),
    ).rejects.toMatchObject({ code: "NETWORK_FAILURE" });

    const transportFailure = new SecureLinkMetadataRetriever({
      resolver: publicResolver,
      transport: { request: async () => Promise.reject(new Error("socket")) },
    });
    await expect(
      transportFailure.retrieve("https://merchant.test/item"),
    ).rejects.toMatchObject({ code: "NETWORK_FAILURE" });
  });

  it("rejects invalid initial and redirected URLs", async () => {
    const retriever = new SecureLinkMetadataRetriever({
      resolver: publicResolver,
      transport: new ScriptedTransport([
        redirectResponse("ftp://merchant.test/file"),
      ]),
    });

    await expect(retriever.retrieve("not a URL")).rejects.toMatchObject({
      code: "INVALID_REDIRECT",
    });
    await expect(
      retriever.retrieve("https://merchant.test/item"),
    ).rejects.toMatchObject({ code: "INVALID_REDIRECT" });
  });

  it("classifies a malformed Location header as an invalid redirect", async () => {
    const retriever = new SecureLinkMetadataRetriever({
      resolver: publicResolver,
      transport: new ScriptedTransport([redirectResponse("http://[invalid")]),
    });

    await expect(
      retriever.retrieve("https://merchant.test/item"),
    ).rejects.toMatchObject({ code: "INVALID_REDIRECT" });
  });

  it("enforces the total deadline during DNS resolution", async () => {
    const expiredBeforeResolution = new SecureLinkMetadataRetriever({
      resolver: publicResolver,
      transport: new ScriptedTransport([]),
      now: sequenceClock([0, LINK_RETRIEVAL_TIMEOUT_MS + 1]),
    });
    await expect(
      expiredBeforeResolution.retrieve("https://merchant.test/item"),
    ).rejects.toMatchObject({ code: "TIMEOUT" });

    const resolutionTimeout = new SecureLinkMetadataRetriever({
      resolver: async () => new Promise(() => undefined),
      transport: new ScriptedTransport([]),
      now: sequenceClock([0, LINK_RETRIEVAL_TIMEOUT_MS - 1]),
    });
    await expect(
      resolutionTimeout.retrieve("https://merchant.test/item"),
    ).rejects.toMatchObject({ code: "TIMEOUT" });
  });

  it("uses title fallback and treats malformed optional metadata as absent", async () => {
    const retriever = new SecureLinkMetadataRetriever({
      resolver: publicResolver,
      transport: new ScriptedTransport([
        htmlResponse(`
          <title>Fallback &#38; &#x52;oad &unknown;</title>
          <meta property='og:description' content=''>
          <meta property=og:image content='data:text/plain,no'>
          <meta property=ignored>
          <meta content=no-key>
        `),
      ]),
    });

    await expect(
      retriever.retrieve("https://merchant.test/item"),
    ).resolves.toEqual({
      title: "Fallback & Road &unknown;",
      description: null,
      imageUrl: null,
      finalUrl: "https://merchant.test/item",
    });
  });

  it.each(["<meta ", "<title>"])(
    "parses malformed repeated %s tags in bounded linear work",
    async (openingTag) => {
      const malformedDocument = `<html><head>${openingTag.repeat(40_000)}</head></html>`;
      const retriever = new SecureLinkMetadataRetriever({
        resolver: publicResolver,
        transport: new ScriptedTransport([htmlResponse(malformedDocument)]),
      });
      const startedAt = performance.now();

      const metadata = await retriever.retrieve("https://merchant.test/item");

      expect(metadata.description).toBeNull();
      expect(metadata.title?.length ?? 0).toBeLessThanOrEqual(500);
      expect(performance.now() - startedAt).toBeLessThan(2_000);
    },
  );

  it("decodes metadata using the declared response charset", async () => {
    const response = htmlResponse("");
    const retriever = new SecureLinkMetadataRetriever({
      resolver: publicResolver,
      transport: new ScriptedTransport([
        {
          ...response,
          contentType: "text/html; charset=iso-8859-1",
          body: Buffer.from("<title>Caf\xe9</title>", "latin1"),
        },
      ]),
    });

    await expect(
      retriever.retrieve("https://merchant.test/item"),
    ).resolves.toMatchObject({ title: "Café" });
  });

  it("falls back to UTF-8 for an unsupported declared charset", async () => {
    const retriever = new SecureLinkMetadataRetriever({
      resolver: publicResolver,
      transport: new ScriptedTransport([
        {
          ...htmlResponse("<title>Trail mug</title>"),
          contentType: "text/html; charset=not-a-real-charset",
        },
      ]),
    });

    await expect(
      retriever.retrieve("https://merchant.test/item"),
    ).resolves.toMatchObject({ title: "Trail mug" });
  });

  it("preserves Unicode text and ignores inactive markup", async () => {
    const retriever = new SecureLinkMetadataRetriever({
      resolver: publicResolver,
      transport: new ScriptedTransport([
        htmlResponse(`
          <title>İstanbul mug</title>
          <!-- <meta property="og:title" content="Commented product"> -->
          <script>"<meta property='og:title' content='Script product'>"</script>
          <meta name="description" content="A real mug">
        `),
      ]),
    });

    await expect(
      retriever.retrieve("https://merchant.test/item"),
    ).resolves.toMatchObject({
      title: "İstanbul mug",
      description: "A real mug",
    });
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

  it("returns redirects without buffering their response body", async () => {
    const { port } = await listen((_, response) => {
      response.writeHead(302, {
        location: "/next",
        "content-type": "text/plain",
      });
      response.end("ignored redirect body");
    });

    await expect(requestFixture(port)).resolves.toMatchObject({
      statusCode: 302,
      location: "/next",
      body: new Uint8Array(),
    });
  });

  it("rejects a response that ignores identity encoding", async () => {
    const encoded = await listen((_, response) => {
      response.writeHead(200, {
        "content-encoding": "gzip",
        "content-type": "text/html",
      });
      response.end("not actually compressed");
    });
    await expect(requestFixture(encoded.port)).rejects.toMatchObject({
      code: "INVALID_CONTENT",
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

  it("enforces an absolute deadline while response bytes keep arriving", async () => {
    const { port } = await listen((_, response) => {
      response.writeHead(200, { "content-type": "text/html" });
      const interval = setInterval(() => response.write("x"), 5);
      response.on("close", () => clearInterval(interval));
    });

    await expect(requestFixture(port, 30)).rejects.toMatchObject({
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

function publicResolver(): Promise<
  readonly [{ readonly address: "93.184.216.34"; readonly family: 4 }]
> {
  return Promise.resolve([{ address: "93.184.216.34", family: 4 }]);
}

function sequenceClock(values: readonly number[]): () => number {
  let index = 0;
  return () => values[Math.min(index++, values.length - 1)] ?? 0;
}
