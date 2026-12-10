import { describe, expect, it } from "vitest";

import { normalizeSourceUrl } from "../../src/application/link-normalization";

describe("source URL normalization", () => {
  it("canonicalizes origin, fragment, and known tracking parameters", () => {
    expect(
      normalizeSourceUrl(
        "https://EXAMPLE.com:443/a?utm_source=x&variant=red#frag",
      ),
    ).toBe("https://example.com/a?variant=red");
  });

  it("preserves meaningful unknown parameters while sorting deterministically", () => {
    expect(
      normalizeSourceUrl(
        "http://Example.COM:80/product?size=10&variant=red&size=9&FBCLID=gone",
      ),
    ).toBe("http://example.com/product?size=10&size=9&variant=red");
  });

  it("keeps different product variants distinct", () => {
    expect(normalizeSourceUrl("https://example.com/a?variant=red")).not.toBe(
      normalizeSourceUrl("https://example.com/a?variant=blue"),
    );
  });

  it("normalizes a terminal DNS dot before later network-policy checks", () => {
    expect(normalizeSourceUrl("https://Example.com./a")).toBe(
      "https://example.com/a",
    );
  });

  it.each(["not a URL", "ftp://example.com/product"])(
    "rejects a source URL outside the ingestion boundary: %s",
    (input) => {
      expect(() => normalizeSourceUrl(input)).toThrow(/source url/i);
    },
  );

  it("rejects source URLs containing credentials", () => {
    const credentialedUrl = new URL("https://example.com/product");
    credentialedUrl.username = "test-user";

    expect(() => normalizeSourceUrl(credentialedUrl.toString())).toThrow(
      /source url/i,
    );
  });

  it("filters large tracking-only queries in bounded work", () => {
    const query = Array.from(
      { length: 8_000 },
      (_, index) => `utm_value_${String(index)}=discarded`,
    ).join("&");
    const startedAt = performance.now();

    expect(normalizeSourceUrl(`https://example.com/item?${query}`)).toBe(
      "https://example.com/item",
    );
    expect(performance.now() - startedAt).toBeLessThan(1_000);
  });
});
