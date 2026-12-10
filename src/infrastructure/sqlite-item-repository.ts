import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";

import type {
  IdempotencyReceipt,
  ItemListPage,
  ItemListQuery,
  ItemRepository,
} from "../application/item-repository";
import {
  LINK_FIELD_SOURCES,
  LINK_RETRIEVAL_FAILURE_CODES,
  type LinkProvenance,
} from "../domain/link-provenance";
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

const receiptRowSchema = z.object({
  operation: z.string(),
  idempotency_key: z.string(),
  payload_hash: z.string(),
  resource_id: z.string(),
  deleted_at: z.string().nullable(),
});

const linkProvenanceRowSchema = z.object({
  normalized_url: z.string(),
  final_url: z.string().nullable(),
  retrieval_status: z.enum(["succeeded", "failed"]),
  failure_code: z.enum(LINK_RETRIEVAL_FAILURE_CODES).nullable(),
  retrieved_at: z.string(),
  title_source: z.enum(LINK_FIELD_SOURCES),
  description_source: z.enum(LINK_FIELD_SOURCES),
  image_url_source: z.enum(LINK_FIELD_SOURCES),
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
    return row === undefined ? null : this.toItemWithProvenance(row);
  }

  public findItemByNormalizedSourceUrl(
    normalizedUrl: string,
  ): WishlistItem | null {
    const row = this.database
      .prepare(
        `
        SELECT wishlist_items.*
        FROM wishlist_items
        INNER JOIN link_ingestions
          ON link_ingestions.item_id = wishlist_items.id
        WHERE link_ingestions.normalized_url = ?
      `,
      )
      .get(normalizedUrl);
    return row === undefined ? null : this.toItemWithProvenance(row);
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

  public insertLinkProvenance(
    itemId: string,
    provenance: LinkProvenance,
  ): void {
    this.database
      .prepare(
        `
        INSERT INTO link_ingestions(
          item_id, normalized_url, final_url, retrieval_status, failure_code,
          retrieved_at, title_source, description_source, image_url_source
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      )
      .run(
        itemId,
        provenance.normalizedUrl,
        provenance.finalUrl,
        provenance.retrievalStatus,
        provenance.failureCode,
        provenance.retrievedAt,
        provenance.fieldSources.title,
        provenance.fieldSources.description,
        provenance.fieldSources.imageUrl,
      );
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
      .map((row) => this.toItemWithProvenance(row));
    return {
      items: rows.slice(0, query.limit),
      hasMore: rows.length > query.limit,
    };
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

  private toItemWithProvenance(row: unknown): WishlistItem {
    const item = toItem(row);
    const provenanceRow = this.database
      .prepare("SELECT * FROM link_ingestions WHERE item_id = ?")
      .get(item.id);
    if (provenanceRow === undefined) {
      return item;
    }
    return {
      ...item,
      linkProvenance: toLinkProvenance(provenanceRow),
    };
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

function toLinkProvenance(row: unknown): LinkProvenance {
  const parsed = linkProvenanceRowSchema.parse(row);
  return {
    normalizedUrl: parsed.normalized_url,
    finalUrl: parsed.final_url,
    retrievalStatus: parsed.retrieval_status,
    failureCode: parsed.failure_code,
    retrievedAt: parsed.retrieved_at,
    fieldSources: {
      title: parsed.title_source,
      description: parsed.description_source,
      imageUrl: parsed.image_url_source,
    },
  };
}
