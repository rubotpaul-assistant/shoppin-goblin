import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  ItemService,
  type ItemWriteResult,
} from "../../src/application/item-service";
import type { WishlistItem } from "../../src/domain/wishlist-item";
import { openDatabase } from "../../src/infrastructure/database";
import { SqliteItemRepository } from "../../src/infrastructure/sqlite-item-repository";

describe("ItemService persistence", () => {
  let directory: string;
  let databasePath: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "shopping-goblin-"));
    databasePath = join(directory, "shopping.sqlite");
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it("persists an exact item across a database restart", () => {
    const firstDatabase = openDatabase(databasePath);
    const firstService = new ItemService(
      new SqliteItemRepository(firstDatabase),
      {
        now: () => new Date("2026-12-09T04:00:00.000Z"),
        createId: () => "item_01HZZZZZZZZZZZZZZZZZZZZZZZ",
      },
    );
    const created = requireItem(
      firstService.create(
        {
          title: "Travel mug",
          desiredQuantity: 2,
          personalRating: 0,
          tags: ["kitchen", "daily"],
        },
        "create-mug",
      ),
    );
    firstDatabase.close();

    const secondDatabase = openDatabase(databasePath);
    const retrieved = new ItemService(
      new SqliteItemRepository(secondDatabase),
    ).get(created.id);
    secondDatabase.close();

    expect(retrieved.data).toEqual(created);
    expect(created.createdAt).toBe("2026-12-09T04:00:00.000Z");
  });

  it("replays the same create and conflicts on changed payload", () => {
    const database = openDatabase(databasePath);
    const service = new ItemService(new SqliteItemRepository(database), {
      createId: () => "item_01HZZZZZZZZZZZZZZZZZZZZZZZ",
    });
    const first = service.create(
      { title: "Desk lamp", notes: "warm light" },
      "create-lamp",
    );
    const replay = service.create(
      { title: "Desk lamp", notes: "warm light" },
      "create-lamp",
    );

    expect(replay).toEqual({ ...first, replayed: true });
    expect(() =>
      service.create({ title: "Other lamp" }, "create-lamp"),
    ).toThrow(/CONFLICT/);
    expect(service.list({}).data.items).toHaveLength(1);
    database.close();
  });

  it("returns a content-free deletion receipt for a replay after deletion", () => {
    const database = openDatabase(databasePath);
    const service = new ItemService(new SqliteItemRepository(database), {
      createId: () => "item_01HZZZZZZZZZZZZZZZZZZZZZZZ",
    });
    const payload = { title: "Private item", notes: "do not retain this" };
    const created = requireItem(service.create(payload, "private-create"));
    service.delete(created.id, "private-delete");

    expect(service.create(payload, "private-create")).toEqual({
      data: { id: created.id, deleted: true },
      ok: true,
      replayed: true,
    });
    const receipts = database
      .prepare(
        "SELECT payload_hash, resource_id, deleted_at FROM idempotency_receipts",
      )
      .all();
    expect(JSON.stringify(receipts)).not.toContain("do not retain this");
    database.close();
  });

  it("updates, archives, lists deterministically, and deletes", () => {
    const database = openDatabase(databasePath);
    let id = 0;
    const service = new ItemService(new SqliteItemRepository(database), {
      createId: () => `item_${String(++id).padStart(26, "0")}`,
      now: () => new Date("2026-12-09T05:00:00.000Z"),
    });
    const first = requireItem(service.create({ title: "B item" }, "create-b"));
    service.create({ title: "A item" }, "create-a");

    expect(
      requireItem(service.update(first.id, { personalRating: 0 }, "rate-b"))
        .personalRating,
    ).toBe(0);
    expect(requireItem(service.archive(first.id, "archive-b")).status).toBe(
      "archived",
    );
    expect(
      service
        .list({ includeArchived: false })
        .data.items.map((item) => item.title),
    ).toEqual(["A item"]);
    expect(service.delete(first.id, "delete-b").data).toEqual({
      id: first.id,
      deleted: true,
    });
    expect(() => service.get(first.id)).toThrow(/NOT_FOUND/);
    database.close();
  });

  it("paginates by title and ID without hiding archived items when requested", () => {
    const database = openDatabase(databasePath);
    let id = 0;
    const service = new ItemService(new SqliteItemRepository(database), {
      createId: () => `item_${String(++id).padStart(26, "0")}`,
    });
    const first = requireItem(
      service.create({ title: "Alpha" }, "create-alpha-1"),
    );
    const second = requireItem(
      service.create({ title: "Alpha" }, "create-alpha-2"),
    );
    service.archive(first.id, "archive-alpha");
    service.create({ title: "Beta" }, "create-beta");

    const pageOne = service.list({ includeArchived: true, limit: 1 }).data;
    const pageTwo = service.list({
      includeArchived: true,
      limit: 1,
      cursor: pageOne.nextCursor,
    }).data;

    expect(pageOne.items.map((item) => item.id)).toEqual([first.id]);
    expect(pageOne.nextCursor).not.toBeNull();
    expect(pageTwo.items.map((item) => item.id)).toEqual([second.id]);
    expect(service.list({ includeArchived: true }).data.items).toHaveLength(3);
    database.close();
  });

  it("rejects invalid pagination and idempotency inputs", () => {
    const database = openDatabase(databasePath);
    const service = new ItemService(new SqliteItemRepository(database));

    for (const limit of [0, 1.5, 101]) {
      expect(() => service.list({ limit })).toThrow(/VALIDATION_ERROR.*Limit/i);
    }
    for (const cursorValue of [
      "not-json",
      Buffer.from("null").toString("base64url"),
      Buffer.from('{"id":"item"}').toString("base64url"),
      Buffer.from('{"title":1,"id":"item"}').toString("base64url"),
      Buffer.from('{"title":"Alpha"}').toString("base64url"),
      Buffer.from('{"title":"Alpha","id":1}').toString("base64url"),
    ]) {
      expect(() => service.list({ cursor: cursorValue })).toThrow(
        /VALIDATION_ERROR.*Cursor/i,
      );
    }
    expect(() => service.create({ title: "Item" }, " ")).toThrow(
      /VALIDATION_ERROR.*Idempotency/i,
    );
    expect(() => service.create({ title: "Item" }, "x".repeat(201))).toThrow(
      /VALIDATION_ERROR.*Idempotency/i,
    );
    database.close();
  });

  it("replays updates and deletes while preserving atomic validation", () => {
    const database = openDatabase(databasePath);
    const service = new ItemService(new SqliteItemRepository(database), {
      createId: () => "item_01HZZZZZZZZZZZZZZZZZZZZZZZ",
      now: () => new Date("2026-12-09T05:30:00.000Z"),
    });
    const created = requireItem(
      service.create({ title: "Atomic item" }, "create"),
    );
    const firstUpdate = service.update(
      created.id,
      { notes: "saved" },
      "update",
    );

    expect(service.update(created.id, { notes: "saved" }, "update")).toEqual({
      ...firstUpdate,
      replayed: true,
    });
    expect(() =>
      service.update(created.id, { desiredQuantity: 0 }, "invalid"),
    ).toThrow();
    expect(service.get(created.id).data.notes).toBe("saved");

    const firstDelete = service.delete(created.id, "delete");
    expect(service.delete(created.id, "delete")).toEqual({
      ...firstDelete,
      replayed: true,
    });
    database.close();
  });

  it("uses runtime defaults and detects corrupt persisted tag shapes", () => {
    const database = openDatabase(":memory:");
    const service = new ItemService(new SqliteItemRepository(database));
    const created = requireItem(
      service.create({ title: "Generated identity" }, "create"),
    );

    expect(created.id).toMatch(/^item_[0-9a-f-]{36}$/u);
    database
      .prepare("UPDATE wishlist_items SET tags_json = '123' WHERE id = ?")
      .run(created.id);
    expect(() => service.get(created.id)).toThrow(/tags are invalid/i);
    database.close();
  });
});

function requireItem(result: ItemWriteResult): WishlistItem {
  if ("deleted" in result.data) {
    throw new Error("Expected a wishlist item, received a deletion receipt");
  }
  return result.data;
}
