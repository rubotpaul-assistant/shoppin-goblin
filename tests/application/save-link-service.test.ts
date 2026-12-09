import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ItemService,
  type ItemWriteResult,
} from "../../src/application/item-service";
import { LinkRetrievalError } from "../../src/application/link-metadata";
import type { WishlistItem } from "../../src/domain/wishlist-item";
import { openDatabase } from "../../src/infrastructure/database";
import { FixtureLinkMetadataRetriever } from "../../src/infrastructure/fixture-link-metadata-retriever";
import { SqliteItemRepository } from "../../src/infrastructure/sqlite-item-repository";

describe("ItemService link ingestion", () => {
  let directory: string;
  let databasePath: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "shopping-link-"));
    databasePath = join(directory, "shopping.sqlite");
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it("persists normalized metadata with honest field provenance", async () => {
    const database = openDatabase(databasePath);
    const service = new ItemService(new SqliteItemRepository(database), {
      createId: () => "item_link_success",
      now: () => new Date("2026-12-09T20:30:00.000Z"),
      linkMetadataRetriever: new FixtureLinkMetadataRetriever({
        "https://merchant.test/shoe?variant=red": {
          title: "Trail shoe",
          description: "A useful shoe",
          imageUrl: null,
          finalUrl: "https://merchant.test/products/shoe?variant=red",
        },
      }),
    });

    const saved = requireItem(
      await service.saveLink(
        {
          sourceUrl:
            "https://MERCHANT.test:443/shoe?utm_source=feed&variant=red#reviews",
        },
        "save-red-shoe",
      ),
    );
    database.close();

    const reopened = openDatabase(databasePath);
    const reloaded = new ItemService(new SqliteItemRepository(reopened)).get(
      saved.id,
    ).data;
    reopened.close();

    expect(reloaded).toEqual(saved);
    expect(saved).toMatchObject({
      title: "Trail shoe",
      description: "A useful shoe",
      imageUrl: null,
      sourceUrl: "https://merchant.test/shoe?variant=red",
      linkProvenance: {
        normalizedUrl: "https://merchant.test/shoe?variant=red",
        finalUrl: "https://merchant.test/products/shoe?variant=red",
        retrievalStatus: "succeeded",
        failureCode: null,
        retrievedAt: "2026-12-09T20:30:00.000Z",
        fieldSources: {
          title: "retrieved",
          description: "retrieved",
          imageUrl: "unavailable",
        },
      },
    });
  });

  it("saves a hostname fallback without inventing unavailable facts", async () => {
    const database = openDatabase(databasePath);
    const service = new ItemService(new SqliteItemRepository(database), {
      createId: () => "item_link_fallback",
      now: () => new Date("2026-12-09T20:31:00.000Z"),
      linkMetadataRetriever: {
        retrieve: () =>
          Promise.reject(
            new LinkRetrievalError(
              "BLOCKED_ADDRESS",
              "The redirect resolved to a private address",
            ),
          ),
      },
    });

    const saved = requireItem(
      await service.saveLink(
        { sourceUrl: "https://merchant.test/private" },
        "save-private",
      ),
    );
    database.close();

    expect(saved).toMatchObject({
      title: "merchant.test",
      description: null,
      imageUrl: null,
      sourceUrl: "https://merchant.test/private",
      linkProvenance: {
        finalUrl: null,
        retrievalStatus: "failed",
        failureCode: "BLOCKED_ADDRESS",
        fieldSources: {
          title: "fallback",
          description: "unavailable",
          imageUrl: "unavailable",
        },
      },
    });
  });

  it("reuses canonical duplicates without fetching or overwriting edits", async () => {
    const database = openDatabase(databasePath);
    const retrieve = vi.fn(() =>
      Promise.resolve({
        title: "Retrieved red shoe",
        description: "Retrieved description",
        imageUrl: null,
        finalUrl: "https://merchant.test/shoe?variant=red",
      }),
    );
    let id = 0;
    const service = new ItemService(new SqliteItemRepository(database), {
      createId: () => `item_link_${String(++id)}`,
      linkMetadataRetriever: { retrieve },
    });
    const first = requireItem(
      await service.saveLink(
        { sourceUrl: "https://merchant.test/shoe?variant=red" },
        "save-red-first",
      ),
    );
    const edited = requireItem(
      service.update(
        first.id,
        { title: "My red shoe", description: "My own notes" },
        "edit-red",
      ),
    );

    const duplicate = requireItem(
      await service.saveLink(
        {
          sourceUrl:
            "https://MERCHANT.test:443/shoe?utm_medium=email&variant=red#top",
        },
        "save-red-again",
      ),
    );
    const blue = requireItem(
      await service.saveLink(
        { sourceUrl: "https://merchant.test/shoe?variant=blue" },
        "save-blue",
      ),
    );
    database.close();

    expect(duplicate).toEqual(edited);
    expect(duplicate.id).toBe(first.id);
    expect(blue.id).not.toBe(first.id);
    expect(retrieve).toHaveBeenCalledTimes(2);
  });

  it("rejects unsafe input before retrieval or persistence", async () => {
    const database = openDatabase(databasePath);
    const retrieve = vi.fn();
    const service = new ItemService(new SqliteItemRepository(database), {
      linkMetadataRetriever: { retrieve },
    });

    await expect(
      service.saveLink({ sourceUrl: "file:///private/item" }, "unsafe"),
    ).rejects.toThrow(/VALIDATION_ERROR.*HTTP or HTTPS/u);
    expect(retrieve).not.toHaveBeenCalled();
    expect(service.list({}).data.items).toHaveLength(0);
    database.close();
  });

  it("records unavailable retrieval when no adapter is configured", async () => {
    const database = openDatabase(databasePath);
    const service = new ItemService(new SqliteItemRepository(database), {
      createId: () => "item_without_adapter",
    });

    const saved = requireItem(
      await service.saveLink(
        { sourceUrl: "https://merchant.test/offline" },
        "save-offline",
      ),
    );
    database.close();

    expect(saved.linkProvenance).toMatchObject({
      retrievalStatus: "failed",
      failureCode: "NETWORK_FAILURE",
    });
  });

  it("converts an unexpected adapter failure into honest provenance", async () => {
    const database = openDatabase(databasePath);
    const service = new ItemService(new SqliteItemRepository(database), {
      createId: () => "item_unexpected_failure",
      linkMetadataRetriever: {
        retrieve: () => Promise.reject(new Error("adapter internals")),
      },
    });

    const saved = requireItem(
      await service.saveLink(
        { sourceUrl: "https://merchant.test/unexpected" },
        "save-unexpected",
      ),
    );
    database.close();

    expect(saved.linkProvenance).toMatchObject({
      retrievalStatus: "failed",
      failureCode: "NETWORK_FAILURE",
    });
  });

  it("replays a successful import with fallback title and retrieved image", async () => {
    const database = openDatabase(databasePath);
    const retrieve = vi.fn(() =>
      Promise.resolve({
        title: null,
        description: null,
        imageUrl: "https://merchant.test/image.jpg",
        finalUrl: "https://merchant.test/no-title",
      }),
    );
    const service = new ItemService(new SqliteItemRepository(database), {
      createId: () => "item_partial_metadata",
      linkMetadataRetriever: { retrieve },
    });

    const first = requireItem(
      await service.saveLink(
        { sourceUrl: "https://merchant.test/no-title" },
        "save-partial",
      ),
    );
    const replay = await service.saveLink(
      { sourceUrl: "https://merchant.test/no-title" },
      "save-partial",
    );
    database.close();

    expect(replay.replayed).toBe(true);
    expect(replay.data).toEqual(first);
    expect(first).toMatchObject({
      title: "merchant.test",
      description: null,
      imageUrl: "https://merchant.test/image.jpg",
      linkProvenance: {
        fieldSources: {
          title: "fallback",
          description: "unavailable",
          imageUrl: "retrieved",
        },
      },
    });
    expect(retrieve).toHaveBeenCalledTimes(1);
  });
});

function requireItem(result: ItemWriteResult): WishlistItem {
  if ("deleted" in result.data) {
    throw new Error("Expected a wishlist item, received a deletion receipt");
  }
  return result.data;
}
