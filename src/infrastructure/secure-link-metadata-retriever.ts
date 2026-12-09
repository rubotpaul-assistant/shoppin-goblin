import { request as requestHttp } from "node:http";
import { request as requestHttps } from "node:https";
import type { LookupFunction } from "node:net";

import {
  LinkRetrievalError,
  type LinkMetadataRetriever,
  type RetrievedLinkMetadata,
} from "../application/link-metadata";
import { normalizeSourceUrl } from "../application/link-normalization";
import {
  NetworkBoundaryError,
  resolvePublicAddresses,
  systemHostResolver,
  type HostResolver,
  type ResolvedAddress,
} from "./network-boundary";

export const MAX_LINK_BODY_BYTES = 2 * 1024 * 1024;
export const MAX_LINK_REDIRECTS = 3;
export const LINK_RETRIEVAL_TIMEOUT_MS = 10_000;

export interface LinkHttpRequest {
  readonly url: URL;
  readonly pinnedAddress: ResolvedAddress;
  readonly timeoutMs: number;
  readonly maxBodyBytes: number;
}

export interface LinkHttpResponse {
  readonly statusCode: number;
  readonly location: string | null;
  readonly contentType: string | null;
  readonly body: Uint8Array;
}

export interface LinkHttpTransport {
  request(input: LinkHttpRequest): Promise<LinkHttpResponse>;
}

interface SecureRetrieverDependencies {
  readonly resolver?: HostResolver;
  readonly transport?: LinkHttpTransport;
  readonly now?: () => number;
}

export class SecureLinkMetadataRetriever implements LinkMetadataRetriever {
  private readonly resolver: HostResolver;
  private readonly transport: LinkHttpTransport;
  private readonly now: () => number;

  public constructor(dependencies: SecureRetrieverDependencies = {}) {
    this.resolver = dependencies.resolver ?? systemHostResolver;
    this.transport = dependencies.transport ?? new NodeLinkHttpTransport();
    this.now = dependencies.now ?? Date.now;
  }

  public async retrieve(sourceUrl: string): Promise<RetrievedLinkMetadata> {
    const deadline = this.now() + LINK_RETRIEVAL_TIMEOUT_MS;
    let currentUrl = parseRetrievalUrl(sourceUrl, "INVALID_REDIRECT");

    for (let redirects = 0; ; redirects += 1) {
      const addresses = await this.resolve(currentUrl, deadline);
      const response = await this.load(currentUrl, addresses[0], deadline);

      if (isRedirect(response.statusCode)) {
        if (response.location === null) {
          throw new LinkRetrievalError(
            "INVALID_REDIRECT",
            "The source returned a redirect without a destination",
          );
        }
        if (redirects >= MAX_LINK_REDIRECTS) {
          throw new LinkRetrievalError(
            "TOO_MANY_REDIRECTS",
            `The source exceeded the ${MAX_LINK_REDIRECTS}-redirect limit`,
          );
        }
        currentUrl = parseRetrievalUrl(
          new URL(response.location, currentUrl).toString(),
          "INVALID_REDIRECT",
        );
        continue;
      }

      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw new LinkRetrievalError(
          "RESPONSE_STATUS",
          "The source returned an unsuccessful response status",
        );
      }
      if (!isHtmlContentType(response.contentType)) {
        throw new LinkRetrievalError(
          "INVALID_CONTENT",
          "The source did not return an HTML document",
        );
      }

      return parseMetadata(response.body, currentUrl);
    }
  }

  private async resolve(
    url: URL,
    deadline: number,
  ): Promise<readonly ResolvedAddress[]> {
    try {
      return await beforeDeadline(
        () => resolvePublicAddresses(url.hostname, this.resolver),
        remainingTime(deadline, this.now),
      );
    } catch (error) {
      if (error instanceof LinkRetrievalError) {
        throw error;
      }
      if (error instanceof NetworkBoundaryError) {
        throw new LinkRetrievalError("BLOCKED_ADDRESS", error.message);
      }
      throw new LinkRetrievalError(
        "NETWORK_FAILURE",
        "The source hostname could not be resolved",
      );
    }
  }

  private async load(
    url: URL,
    pinnedAddress: ResolvedAddress | undefined,
    deadline: number,
  ): Promise<LinkHttpResponse> {
    if (pinnedAddress === undefined) {
      throw new LinkRetrievalError(
        "NETWORK_FAILURE",
        "The source hostname did not provide a usable address",
      );
    }
    try {
      return await this.transport.request({
        url,
        pinnedAddress,
        timeoutMs: remainingTime(deadline, this.now),
        maxBodyBytes: MAX_LINK_BODY_BYTES,
      });
    } catch (error) {
      if (error instanceof LinkRetrievalError) {
        throw error;
      }
      throw new LinkRetrievalError(
        "NETWORK_FAILURE",
        "The source document could not be retrieved",
      );
    }
  }
}

export class NodeLinkHttpTransport implements LinkHttpTransport {
  public async request(input: LinkHttpRequest): Promise<LinkHttpResponse> {
    return new Promise((resolve, reject) => {
      const lookup = createPinnedLookup(input.pinnedAddress);
      const request = selectRequest(input.url)({
        protocol: input.url.protocol,
        hostname: unwrapHostname(input.url.hostname),
        port: input.url.port === "" ? undefined : input.url.port,
        path: `${input.url.pathname}${input.url.search}`,
        method: "GET",
        family: input.pinnedAddress.family,
        lookup,
        headers: {
          accept: "text/html,application/xhtml+xml",
          "accept-encoding": "identity",
          host: input.url.host,
          "user-agent": "Shoppin-Goblin/0.1 link-metadata",
        },
        agent: false,
      });
      const deadline = setTimeout(
        () => {
          request.destroy(
            new LinkRetrievalError(
              "TIMEOUT",
              "The source retrieval exceeded the ten-second limit",
            ),
          );
        },
        Math.max(1, input.timeoutMs),
      );
      const succeed = (response: LinkHttpResponse): void => {
        clearTimeout(deadline);
        resolve(response);
      };
      const fail = (error: Error): void => {
        clearTimeout(deadline);
        reject(error);
      };

      request.on("error", fail);
      request.on("response", (response) => {
        const statusCode = response.statusCode ?? 0;
        const location = firstHeader(response.headers.location);
        const contentType = firstHeader(response.headers["content-type"]);
        if (isRedirect(statusCode)) {
          response.resume();
          succeed({
            statusCode,
            location,
            contentType,
            body: new Uint8Array(),
          });
          return;
        }

        const contentEncoding = firstHeader(
          response.headers["content-encoding"],
        );
        if (
          contentEncoding !== null &&
          contentEncoding.toLowerCase() !== "identity"
        ) {
          fail(
            new LinkRetrievalError(
              "INVALID_CONTENT",
              "The source ignored the bounded identity-encoding request",
            ),
          );
          response.destroy();
          return;
        }
        if (declaredBodyTooLarge(response.headers["content-length"], input)) {
          fail(bodyTooLargeError());
          response.destroy();
          return;
        }

        const chunks: Buffer[] = [];
        let byteCount = 0;
        response.on("data", (chunk: Buffer) => {
          byteCount += chunk.byteLength;
          if (byteCount > input.maxBodyBytes) {
            fail(bodyTooLargeError());
            response.destroy();
            return;
          }
          chunks.push(chunk);
        });
        response.on("error", fail);
        response.on("end", () => {
          succeed({
            statusCode,
            location,
            contentType,
            body: Buffer.concat(chunks, byteCount),
          });
        });
      });
      request.end();
    });
  }
}

function createPinnedLookup(address: ResolvedAddress): LookupFunction {
  return (_hostname, options, callback) => {
    if (options.all === true) {
      callback(null, [address]);
      return;
    }
    callback(null, address.address, address.family);
  };
}

function selectRequest(url: URL): typeof requestHttp {
  return url.protocol === "https:" ? requestHttps : requestHttp;
}

function declaredBodyTooLarge(
  header: string | undefined,
  input: LinkHttpRequest,
): boolean {
  if (header === undefined) {
    return false;
  }
  const declaredLength = Number(header);
  return (
    !Number.isSafeInteger(declaredLength) ||
    declaredLength < 0 ||
    declaredLength > input.maxBodyBytes
  );
}

function bodyTooLargeError(): LinkRetrievalError {
  return new LinkRetrievalError(
    "BODY_TOO_LARGE",
    "The source response exceeded the 2 MiB limit",
  );
}

function firstHeader(value: string | string[] | undefined): string | null {
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}

function isRedirect(statusCode: number): boolean {
  return [301, 302, 303, 307, 308].includes(statusCode);
}

function isHtmlContentType(contentType: string | null): boolean {
  if (contentType === null) {
    return false;
  }
  const mediaType = contentType.split(";", 1)[0]?.trim().toLowerCase();
  return mediaType === "text/html" || mediaType === "application/xhtml+xml";
}

function parseMetadata(body: Uint8Array, finalUrl: URL): RetrievedLinkMetadata {
  const html = Buffer.from(body).toString("utf8");
  const meta = readMetaElements(html);
  const title = boundedText(
    meta.get("property:og:title") ?? readTitleElement(html),
    500,
  );
  const description = boundedText(
    meta.get("property:og:description") ?? meta.get("name:description") ?? null,
    5_000,
  );
  const imageUrl = normalizeMetadataUrl(
    meta.get("property:og:image") ?? null,
    finalUrl,
  );
  return {
    title,
    description,
    imageUrl,
    finalUrl: finalUrl.toString(),
  };
}

function readMetaElements(html: string): ReadonlyMap<string, string> {
  const values = new Map<string, string>();
  for (const match of html.matchAll(/<meta\b[^>]*>/giu)) {
    const attributes = readAttributes(match[0]);
    const keyName = attributes.get("property") ?? attributes.get("name");
    const keyType = attributes.has("property") ? "property" : "name";
    const content = attributes.get("content");
    if (keyName !== undefined && content !== undefined) {
      values.set(`${keyType}:${keyName.toLowerCase()}`, content);
    }
  }
  return values;
}

function readAttributes(element: string): ReadonlyMap<string, string> {
  const attributes = new Map<string, string>();
  const expression =
    /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gu;
  for (const match of element.matchAll(expression)) {
    const name = match[1]?.toLowerCase();
    if (name !== undefined && name !== "meta") {
      attributes.set(name, match[2] ?? match[3] ?? match[4] ?? "");
    }
  }
  return attributes;
}

function readTitleElement(html: string): string | null {
  return /<title\b[^>]*>([\s\S]*?)<\/title>/iu.exec(html)?.[1] ?? null;
}

function boundedText(
  value: string | null,
  maximumLength: number,
): string | null {
  if (value === null) {
    return null;
  }
  const normalized = decodeHtmlEntities(value).replace(/\s+/gu, " ").trim();
  return normalized === "" ? null : normalized.slice(0, maximumLength);
}

function decodeHtmlEntities(value: string): string {
  const named: Readonly<Record<string, string>> = {
    amp: "&",
    apos: "'",
    gt: ">",
    lt: "<",
    nbsp: " ",
    quot: '"',
  };
  return value.replace(
    /&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/giu,
    (
      entity,
      decimal: string | undefined,
      hex: string | undefined,
      name: string | undefined,
    ) => {
      if (decimal !== undefined) {
        return safeCodePoint(Number.parseInt(decimal, 10), entity);
      }
      if (hex !== undefined) {
        return safeCodePoint(Number.parseInt(hex, 16), entity);
      }
      return name === undefined
        ? entity
        : (named[name.toLowerCase()] ?? entity);
    },
  );
}

function safeCodePoint(codePoint: number, fallback: string): string {
  try {
    return String.fromCodePoint(codePoint);
  } catch {
    return fallback;
  }
}

function normalizeMetadataUrl(value: string | null, base: URL): string | null {
  if (value === null) {
    return null;
  }
  try {
    return normalizeSourceUrl(
      new URL(decodeHtmlEntities(value), base).toString(),
    );
  } catch {
    return null;
  }
}

function parseRetrievalUrl(
  value: string,
  failureCode: "INVALID_REDIRECT",
): URL {
  try {
    return new URL(normalizeSourceUrl(value));
  } catch {
    throw new LinkRetrievalError(
      failureCode,
      "The source redirect destination is not a safe HTTP or HTTPS URL",
    );
  }
}

function remainingTime(deadline: number, now: () => number): number {
  const remaining = deadline - now();
  if (remaining <= 0) {
    throw new LinkRetrievalError(
      "TIMEOUT",
      "The source retrieval exceeded the ten-second limit",
    );
  }
  return remaining;
}

async function beforeDeadline<Result>(
  operation: () => Promise<Result>,
  timeoutMs: number,
): Promise<Result> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation(),
      new Promise<Result>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(
            new LinkRetrievalError(
              "TIMEOUT",
              "The source retrieval exceeded the ten-second limit",
            ),
          );
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function unwrapHostname(hostname: string): string {
  return hostname.startsWith("[") && hostname.endsWith("]")
    ? hostname.slice(1, -1)
    : hostname;
}
