import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";

import type {
  IdempotencyReceipt,
  ItemListPage,
  ItemListQuery,
  ItemRepository,
  SettledItem,
  StatusCounts,
} from "../application/item-repository";
import {
  ITEM_PRIORITIES,
  ITEM_STATUSES,
  type WishlistItem,
} from "../domain/wishlist-item";

const itemRowSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  category: z.string().nullable(),
  image_url: z.string().nullable(),
  source_url: z.string().nullable(),
  notes: z.string().nullable(),
  desired_quantity: z.number().int(),
  priority: z.enum(ITEM_PRIORITIES),
  personal_rating: z.number().int().nullable(),
  tags_json: z.string(),
  status: z.enum(ITEM_STATUSES),
  created_at: z.string(),
  updated_at: z.string(),
});

const statusCountRowSchema = z.object({
  status: z.enum(ITEM_STATUSES),
  count: z.number().int(),
});

const settledRowSchema = z.object({
  title: z.string(),
  status: z.enum(["rejected", "archived"]),
  updated_at: z.string(),
});

const receiptRowSchema = z.object({
  operation: z.string(),
  idempotency_key: z.string(),
  payload_hash: z.string(),
  resource_id: z.string(),
  deleted_at: z.string().nullable(),
});

export class SqliteItemRepository implements ItemRepository {
  public constructor(private readonly database: DatabaseSync) {}

  public transaction<Result>(work: () => Result): Result {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.database.exec("COMMIT");
      return result;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  public findItem(id: string): WishlistItem | null {
    const row = this.database
      .prepare("SELECT * FROM wishlist_items WHERE id = ?")
      .get(id);
    return row === undefined ? null : toItem(row);
  }

  public insertItem(item: WishlistItem): void {
    this.database
      .prepare(
        `
        INSERT INTO wishlist_items(
          id, title, description, category, image_url, source_url, notes,
          desired_quantity, priority, personal_rating, tags_json, status,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      )
      .run(...itemValues(item));
  }

  public replaceItem(item: WishlistItem): void {
    this.database
      .prepare(
        `
        UPDATE wishlist_items SET
          title = ?, description = ?, category = ?, image_url = ?,
          source_url = ?, notes = ?, desired_quantity = ?, priority = ?,
          personal_rating = ?, tags_json = ?, status = ?, updated_at = ?
        WHERE id = ?
      `,
      )
      .run(
        item.title,
        item.description,
        item.category,
        item.imageUrl,
        item.sourceUrl,
        item.notes,
        item.desiredQuantity,
        item.priority,
        item.personalRating,
        JSON.stringify(item.tags),
        item.status,
        item.updatedAt,
        item.id,
      );
  }

  public removeItem(id: string): boolean {
    const result = this.database
      .prepare("DELETE FROM wishlist_items WHERE id = ?")
      .run(id);
    return result.changes === 1;
  }

  public listItems(query: ItemListQuery): ItemListPage {
    const visibilityClause = query.includeArchived
      ? "1 = 1"
      : "status != 'archived'";
    const cursorClause =
      query.afterTitle === null
        ? "1 = 1"
        : "(title COLLATE NOCASE > ? COLLATE NOCASE OR (title COLLATE NOCASE = ? COLLATE NOCASE AND id > ?))";
    const values =
      query.afterTitle === null
        ? [query.limit + 1]
        : [query.afterTitle, query.afterTitle, query.afterId, query.limit + 1];
    const rows = this.database
      .prepare(
        `
        SELECT * FROM wishlist_items
        WHERE ${visibilityClause} AND ${cursorClause}
        ORDER BY title COLLATE NOCASE ASC, id ASC
        LIMIT ?
      `,
      )
      .all(...values)
      .map(toItem);
    return {
      items: rows.slice(0, query.limit),
      hasMore: rows.length > query.limit,
    };
  }

  public countByStatus(): StatusCounts {
    const counts = {
      considering: 0,
      researching: 0,
      waiting: 0,
      ready: 0,
      purchased: 0,
      rejected: 0,
      archived: 0,
    };
    const rows = this.database
      .prepare(
        "SELECT status, COUNT(*) AS count FROM wishlist_items GROUP BY status",
      )
      .all();
    for (const row of rows) {
      const { status, count } = statusCountRowSchema.parse(row);
      counts[status] = count;
    }
    return counts;
  }

  public listSettledSince(since: string): SettledItem[] {
    return this.database
      .prepare(
        `
        SELECT title, status, updated_at FROM wishlist_items
        WHERE status IN ('rejected', 'archived') AND updated_at >= ?
        ORDER BY updated_at DESC, title COLLATE NOCASE ASC, id ASC
      `,
      )
      .all(since)
      .map((row) => {
        const { title, status, updated_at } = settledRowSchema.parse(row);
        return { title, status, updatedAt: updated_at };
      });
  }

  public findReceipt(
    operation: string,
    key: string,
  ): IdempotencyReceipt | null {
    const row = this.database
      .prepare(
        "SELECT * FROM idempotency_receipts WHERE operation = ? AND idempotency_key = ?",
      )
      .get(operation, key);
    if (row === undefined) {
      return null;
    }
    const parsed = receiptRowSchema.parse(row);
    return {
      operation: parsed.operation,
      key: parsed.idempotency_key,
      payloadHash: parsed.payload_hash,
      resourceId: parsed.resource_id,
      deletedAt: parsed.deleted_at,
    };
  }

  public insertReceipt(receipt: IdempotencyReceipt): void {
    this.database
      .prepare(
        `
        INSERT INTO idempotency_receipts(
          operation, idempotency_key, payload_hash, resource_id, deleted_at
        ) VALUES (?, ?, ?, ?, ?)
      `,
      )
      .run(
        receipt.operation,
        receipt.key,
        receipt.payloadHash,
        receipt.resourceId,
        receipt.deletedAt,
      );
  }

  public markResourceReceiptsDeleted(
    resourceId: string,
    deletedAt: string,
  ): void {
    this.database
      .prepare(
        "UPDATE idempotency_receipts SET deleted_at = ? WHERE resource_id = ?",
      )
      .run(deletedAt, resourceId);
  }
}

function itemValues(item: WishlistItem): readonly (string | number | null)[] {
  return [
    item.id,
    item.title,
    item.description,
    item.category,
    item.imageUrl,
    item.sourceUrl,
    item.notes,
    item.desiredQuantity,
    item.priority,
    item.personalRating,
    JSON.stringify(item.tags),
    item.status,
    item.createdAt,
    item.updatedAt,
  ];
}

function toItem(row: unknown): WishlistItem {
  const parsed = itemRowSchema.parse(row);
  const tags: unknown = JSON.parse(parsed.tags_json);
  if (!Array.isArray(tags) || !tags.every((tag) => typeof tag === "string")) {
    throw new Error("Stored wishlist item tags are invalid");
  }
  return {
    id: parsed.id,
    title: parsed.title,
    description: parsed.description,
    category: parsed.category,
    imageUrl: parsed.image_url,
    sourceUrl: parsed.source_url,
    notes: parsed.notes,
    desiredQuantity: parsed.desired_quantity,
    priority: parsed.priority,
    personalRating: parsed.personal_rating,
    tags,
    status: parsed.status,
    createdAt: parsed.created_at,
    updatedAt: parsed.updated_at,
  };
}
