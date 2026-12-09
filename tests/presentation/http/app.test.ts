import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  ItemService,
  type DeletionReceipt,
  type ServiceResult,
} from "../../../src/application/item-service";
import type { WishlistItem } from "../../../src/domain/wishlist-item";
import { openDatabase } from "../../../src/infrastructure/database";
import { FixtureLinkMetadataRetriever } from "../../../src/infrastructure/fixture-link-metadata-retriever";
import { SqliteItemRepository } from "../../../src/infrastructure/sqlite-item-repository";
import { buildHttpApp } from "../../../src/presentation/http/app";
import { listenOnLoopback } from "../../../src/presentation/http/server";

const HOST = "127.0.0.1:3000";
const ORIGIN = `http://${HOST}`;

describe("wishlist item HTTP API", () => {
  let database: ReturnType<typeof openDatabase>;
  let app: ReturnType<typeof buildHttpApp>;

  beforeEach(() => {
    database = openDatabase(":memory:");
    app = buildHttpApp({
      service: new ItemService(new SqliteItemRepository(database), {
        createId: () => "item_01HZZZZZZZZZZZZZZZZZZZZZZZ",
        now: () => new Date("2026-12-09T06:00:00.000Z"),
        linkMetadataRetriever: new FixtureLinkMetadataRetriever({
          "https://merchant.test/item": {
            title: "Merchant item",
            description: null,
            imageUrl: null,
          },
        }),
      }),
    });
  });

  afterEach(async () => {
    await app.close();
    database.close();
  });

  it("runs the item lifecycle through the shared service", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/items",
      headers: mutationHeaders("create"),
      payload: { title: "  Camp chair  ", personalRating: 0 },
    });
    const createdBody = created.json<ServiceResult<WishlistItem>>();
    const id = createdBody.data.id;

    const retrieved = await app.inject({
      method: "GET",
      url: `/api/items/${id}`,
    });
    const updated = await app.inject({
      method: "PATCH",
      url: `/api/items/${id}`,
      headers: mutationHeaders("update"),
      payload: { notes: "packs small" },
    });
    const listed = await app.inject({
      method: "GET",
      url: "/api/items?includeArchived=false&limit=10",
    });
    const archived = await app.inject({
      method: "POST",
      url: `/api/items/${id}/archive`,
      headers: mutationHeaders("archive"),
    });
    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/items/${id}`,
      headers: mutationHeaders("delete"),
    });

    expect(created.statusCode).toBe(200);
    expect(createdBody.data).toMatchObject({
      title: "Camp chair",
      personalRating: 0,
      desiredQuantity: 1,
    });
    expect(retrieved.json<ServiceResult<WishlistItem>>().data.id).toBe(id);
    expect(updated.json<ServiceResult<WishlistItem>>().data.notes).toBe(
      "packs small",
    );
    expect(
      listed.json<ServiceResult<{ items: WishlistItem[] }>>().data.items,
    ).toHaveLength(1);
    expect(archived.json<ServiceResult<WishlistItem>>().data.status).toBe(
      "archived",
    );
    expect(deleted.json<ServiceResult<DeletionReceipt>>().data).toEqual({
      id,
      deleted: true,
    });
  });

  it("saves a normalized link with provenance through HTTP", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/links",
      headers: mutationHeaders("save-link"),
      payload: {
        sourceUrl: "https://MERCHANT.test:443/item?utm_source=test#description",
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json<ServiceResult<WishlistItem>>().data).toMatchObject({
      title: "Merchant item",
      sourceUrl: "https://merchant.test/item",
      linkProvenance: {
        retrievalStatus: "succeeded",
        failureCode: null,
        fieldSources: { title: "retrieved" },
      },
    });
  });

  it.each([
    [undefined, HOST],
    ["https://127.0.0.1:3000", HOST],
    ["http://evil.example", HOST],
    ["http://127.0.0.1:3000", "localhost:3000"],
    ["not a url", HOST],
  ])("rejects unsafe mutation origin %j for host %j", async (origin, host) => {
    const headers: Record<string, string> = {
      host,
      "idempotency-key": "blocked",
    };
    if (origin !== undefined) {
      headers.origin = origin;
    }

    const response = await app.inject({
      method: "POST",
      url: "/api/items",
      headers,
      payload: { title: "Blocked" },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json<ErrorEnvelope>().error).toMatchObject({
      code: "UNAUTHORIZED",
      field: "origin",
    });
  });

  it("returns actionable, content-safe validation and not-found errors", async () => {
    const missingKey = await app.inject({
      method: "POST",
      url: "/api/items",
      headers: { host: HOST, origin: ORIGIN },
      payload: { title: "Private title", notes: "private note" },
    });
    const invalid = await app.inject({
      method: "POST",
      url: "/api/items",
      headers: mutationHeaders("invalid"),
      payload: {
        title: "Private title",
        notes: "private note",
        personalRating: true,
        extra: "unknown",
      },
    });
    const missing = await app.inject({
      method: "GET",
      url: "/api/items/missing",
    });
    const unknownQuery = await app.inject({
      method: "GET",
      url: "/api/items?surprise=true",
    });

    expect(missingKey.statusCode).toBe(400);
    expect(missingKey.json<ErrorEnvelope>().error.field).toBe(
      "idempotency_key",
    );
    expect(invalid.statusCode).toBe(400);
    expect(invalid.body).not.toContain("private note");
    expect(missing.statusCode).toBe(404);
    expect(missing.json<ErrorEnvelope>().error.code).toBe("NOT_FOUND");
    expect(unknownQuery.statusCode).toBe(400);
  });

  it("binds to loopback by default", async () => {
    const address = await listenOnLoopback(app, { port: 0 });
    const serverAddress = app.server.address() as AddressInfo;

    expect(address).toMatch(/^http:\/\/127\.0\.0\.1:/u);
    expect(serverAddress.address).toBe("127.0.0.1");
  });

  it("serves existing and newly built browser assets from the static root", async () => {
    const directory = mkdtempSync(join(tmpdir(), "shoppin-web-"));
    writeFileSync(join(directory, "index.html"), "<h1>Shoppin Goblin</h1>");
    const staticApp = buildHttpApp({
      service: new ItemService(new SqliteItemRepository(database)),
      staticRoot: directory,
    });

    try {
      const response = await staticApp.inject({ method: "GET", url: "/" });
      writeFileSync(
        join(directory, "watched-build.js"),
        "window.ready = true;",
      );
      const watchedAsset = await staticApp.inject({
        method: "GET",
        url: "/watched-build.js",
      });

      expect(response.statusCode).toBe(200);
      expect(response.body).toContain("Shoppin Goblin");
      expect(response.headers["content-type"]).toContain("text/html");
      expect(watchedAsset.statusCode).toBe(200);
      expect(watchedAsset.body).toContain("window.ready");
    } finally {
      await staticApp.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

function mutationHeaders(key: string): Record<string, string> {
  return { host: HOST, origin: ORIGIN, "idempotency-key": key };
}

interface ErrorEnvelope {
  readonly ok: false;
  readonly error: {
    readonly code: string;
    readonly field: string | null;
    readonly message: string;
  };
}
