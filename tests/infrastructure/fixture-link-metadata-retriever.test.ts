import { describe, expect, it } from "vitest";

import { FixtureLinkMetadataRetriever } from "../../src/infrastructure/fixture-link-metadata-retriever";

describe("fixture link metadata retriever", () => {
  it("matches fixtures through the production URL normalizer", async () => {
    const retriever = new FixtureLinkMetadataRetriever({
      "https://example.test/item?variant=red": {
        title: "Red shoes",
        description: null,
        imageUrl: null,
      },
    });

    await expect(
      retriever.retrieve(
        "https://EXAMPLE.test:443/item?utm_source=test&variant=red#details",
      ),
    ).resolves.toEqual({
      title: "Red shoes",
      description: null,
      imageUrl: null,
      finalUrl: "https://example.test/item?variant=red",
    });
  });

  it("replays explicit failures without attempting a network request", async () => {
    const retriever = new FixtureLinkMetadataRetriever({
      "https://example.test/private": { failure: "BLOCKED_ADDRESS" },
    });

    await expect(
      retriever.retrieve("https://example.test/private"),
    ).rejects.toMatchObject({ code: "BLOCKED_ADDRESS" });
  });

  it("fails explicitly when a normalized fixture is absent", async () => {
    const retriever = new FixtureLinkMetadataRetriever({});

    await expect(
      retriever.retrieve("https://example.test/missing"),
    ).rejects.toMatchObject({ code: "NETWORK_FAILURE" });
  });
});
