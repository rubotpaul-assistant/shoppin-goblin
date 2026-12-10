import { createHash, randomUUID } from "node:crypto";

import {
  parseSaveLink,
  type LinkProvenance,
  type LinkRetrievalFailureCode,
} from "../domain/link-provenance";
import {
  parseCreateItem,
  parseItemPatch,
  type ItemPatch,
  type WishlistItem,
} from "../domain/wishlist-item";
import type { IdempotencyReceipt, ItemRepository } from "./item-repository";
import {
  LinkRetrievalError,
  type LinkMetadataRetriever,
  type RetrievedLinkMetadata,
} from "./link-metadata";
import { normalizeSourceUrl } from "./link-normalization";

const DEFAULT_OWNER = "local-owner";
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

export type DeletionReceipt = Readonly<{ id: string; deleted: true }>;

export interface ServiceResult<Data> {
  readonly ok: true;
  readonly data: Data;
  readonly replayed?: true;
}

export type ItemWriteResult =
  ServiceResult<WishlistItem> | ServiceResult<DeletionReceipt>;

export class ApplicationError extends Error {
  public constructor(
    public readonly code: "CONFLICT" | "NOT_FOUND" | "VALIDATION_ERROR",
    message: string,
    public readonly field: string | null = null,
  ) {
    super(`${code}: ${message}`);
    this.name = "ApplicationError";
  }
}

interface ItemServiceDependencies {
  readonly now?: () => Date;
  readonly createId?: () => string;
  readonly ownerId?: string;
  readonly linkMetadataRetriever?: LinkMetadataRetriever;
}

interface ListItemsInput {
  readonly includeArchived?: boolean;
  readonly limit?: number;
  readonly cursor?: string | null;
}

interface ItemCursor {
  readonly title: string;
  readonly id: string;
}

export class ItemService {
  private readonly now: () => Date;
  private readonly createId: () => string;
  private readonly ownerId: string;
  private readonly linkMetadataRetriever: LinkMetadataRetriever | null;

  public constructor(
    private readonly repository: ItemRepository,
    dependencies: ItemServiceDependencies = {},
  ) {
    this.now = dependencies.now ?? (() => new Date());
    this.createId = dependencies.createId ?? (() => `item_${randomUUID()}`);
    this.ownerId = dependencies.ownerId ?? DEFAULT_OWNER;
    this.linkMetadataRetriever = dependencies.linkMetadataRetriever ?? null;
  }

  public create(input: unknown, idempotencyKey: string): ItemWriteResult {
    const parsed = parseCreateItem(input);
    return this.repository.transaction(() => {
      const operation = "create-item";
      const replay = this.replay(operation, idempotencyKey, parsed);
      if (replay !== null) {
        return replay;
      }

      const timestamp = this.now().toISOString();
      const item: WishlistItem = {
        id: this.createId(),
        ...parsed,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      this.repository.insertItem(item);
      this.remember(operation, idempotencyKey, parsed, item.id);
      return { ok: true, data: item };
    });
  }

  public get(id: string): ServiceResult<WishlistItem> {
    return { ok: true, data: this.requireItem(id) };
  }

  public async saveLink(
    input: unknown,
    idempotencyKey: string,
  ): Promise<ItemWriteResult> {
    const parsed = parseSaveLink(input);
    const normalizedUrl = normalizeLinkInput(parsed.sourceUrl);
    const payload = { sourceUrl: normalizedUrl };
    const operation = "save-link";
    const existing = this.repository.transaction(() =>
      this.replayOrReuseLink(operation, idempotencyKey, payload, normalizedUrl),
    );
    if (existing !== null) {
      return existing;
    }

    const retrieval = await this.retrieveLink(normalizedUrl);
    return this.repository.transaction(() => {
      const concurrent = this.replayOrReuseLink(
        operation,
        idempotencyKey,
        payload,
        normalizedUrl,
      );
      if (concurrent !== null) {
        return concurrent;
      }

      const timestamp = this.now().toISOString();
      const item = createImportedItem(
        this.createId(),
        normalizedUrl,
        timestamp,
        retrieval,
      );
      const provenance = createLinkProvenance(
        normalizedUrl,
        timestamp,
        retrieval,
      );
      this.repository.insertItem(item);
      this.repository.insertLinkProvenance(item.id, provenance);
      this.remember(operation, idempotencyKey, payload, item.id);
      return {
        ok: true,
        data: { ...item, linkProvenance: provenance },
      };
    });
  }

  public update(
    id: string,
    input: unknown,
    idempotencyKey: string,
  ): ItemWriteResult {
    const patch = parseItemPatch(input);
    return this.applyPatch(id, patch, idempotencyKey, `update-item:${id}`);
  }

  public archive(id: string, idempotencyKey: string): ItemWriteResult {
    return this.applyPatch(
      id,
      { status: "archived" },
      idempotencyKey,
      `archive-item:${id}`,
    );
  }

  public delete(
    id: string,
    idempotencyKey: string,
  ): ServiceResult<DeletionReceipt> {
    return this.repository.transaction(() => {
      const operation = `delete-item:${id}`;
      const payload = { id };
      const replay = this.replay(operation, idempotencyKey, payload);
      if (replay !== null) {
        if ("deleted" in replay.data) {
          return { ok: true, data: replay.data, replayed: true };
        }
        throw new Error("Deletion receipt invariant violated");
      }
      this.requireItem(id);
      this.repository.removeItem(id);
      const deletedAt = this.now().toISOString();
      this.repository.markResourceReceiptsDeleted(id, deletedAt);
      this.remember(operation, idempotencyKey, payload, id, deletedAt);
      return { ok: true, data: { id, deleted: true } };
    });
  }

  public list(input: ListItemsInput): ServiceResult<{
    items: WishlistItem[];
    nextCursor: string | null;
  }> {
    const limit = validateLimit(input.limit ?? DEFAULT_LIMIT);
    const cursor = decodeCursor(input.cursor ?? null);
    const page = this.repository.listItems({
      includeArchived: input.includeArchived ?? false,
      limit,
      afterTitle: cursor?.title ?? null,
      afterId: cursor?.id ?? null,
    });
    const lastItem = page.items[page.items.length - 1];
    const nextCursor =
      page.hasMore && lastItem !== undefined
        ? encodeCursor({ title: lastItem.title, id: lastItem.id })
        : null;
    return { ok: true, data: { items: page.items, nextCursor } };
  }

  private applyPatch(
    id: string,
    patch: ItemPatch,
    idempotencyKey: string,
    operation: string,
  ): ItemWriteResult {
    return this.repository.transaction(() => {
      const replay = this.replay(operation, idempotencyKey, patch);
      if (replay !== null) {
        return replay;
      }
      const current = this.requireItem(id);
      const item: WishlistItem = {
        ...current,
        ...patch,
        updatedAt: this.now().toISOString(),
      };
      this.repository.replaceItem(item);
      this.remember(operation, idempotencyKey, patch, id);
      return { ok: true, data: item };
    });
  }

  private replayOrReuseLink(
    operation: string,
    idempotencyKey: string,
    payload: unknown,
    normalizedUrl: string,
  ): ItemWriteResult | null {
    const replay = this.replay(operation, idempotencyKey, payload);
    if (replay !== null) {
      return replay;
    }
    const duplicate =
      this.repository.findItemByNormalizedSourceUrl(normalizedUrl);
    if (duplicate === null) {
      return null;
    }
    this.remember(operation, idempotencyKey, payload, duplicate.id);
    return { ok: true, data: duplicate };
  }

  private async retrieveLink(normalizedUrl: string): Promise<LinkRetrieval> {
    if (this.linkMetadataRetriever === null) {
      return { metadata: null, failureCode: "NETWORK_FAILURE" };
    }
    try {
      return {
        metadata: await this.linkMetadataRetriever.retrieve(normalizedUrl),
        failureCode: null,
      };
    } catch (error) {
      return {
        metadata: null,
        failureCode:
          error instanceof LinkRetrievalError ? error.code : "NETWORK_FAILURE",
      };
    }
  }

  private replay(
    operation: string,
    key: string,
    payload: unknown,
  ): ItemWriteResult | null {
    validateIdempotencyKey(key);
    const receipt = this.repository.findReceipt(
      this.scopedOperation(operation),
      key,
    );
    if (receipt === null) {
      return null;
    }
    if (receipt.payloadHash !== hashPayload(payload)) {
      throw new ApplicationError(
        "CONFLICT",
        "This idempotency key was already used with a different payload; retry with the original payload or a new key",
        "idempotency_key",
      );
    }
    if (receipt.deletedAt !== null) {
      return {
        ok: true,
        data: { id: receipt.resourceId, deleted: true },
        replayed: true,
      };
    }
    const item = this.requireItem(receipt.resourceId);
    return { ok: true, data: item, replayed: true };
  }

  private remember(
    operation: string,
    key: string,
    payload: unknown,
    resourceId: string,
    deletedAt: string | null = null,
  ): void {
    validateIdempotencyKey(key);
    const receipt: IdempotencyReceipt = {
      operation: this.scopedOperation(operation),
      key,
      payloadHash: hashPayload(payload),
      resourceId,
      deletedAt,
    };
    this.repository.insertReceipt(receipt);
  }

  private requireItem(id: string): WishlistItem {
    const item = this.repository.findItem(id);
    if (item === null) {
      throw new ApplicationError(
        "NOT_FOUND",
        "Wishlist item was not found; refresh the list and use an existing item ID",
        "id",
      );
    }
    return item;
  }

  private scopedOperation(operation: string): string {
    return `${this.ownerId}:${operation}`;
  }
}

interface LinkRetrieval {
  readonly metadata: RetrievedLinkMetadata | null;
  readonly failureCode: LinkRetrievalFailureCode | null;
}

function normalizeLinkInput(sourceUrl: string): string {
  try {
    return normalizeSourceUrl(sourceUrl);
  } catch {
    throw new ApplicationError(
      "VALIDATION_ERROR",
      "Source URL must be a safe HTTP or HTTPS URL without credentials",
      "sourceUrl",
    );
  }
}

function createImportedItem(
  id: string,
  normalizedUrl: string,
  timestamp: string,
  retrieval: LinkRetrieval,
): WishlistItem {
  const title = retrieval.metadata?.title ?? new URL(normalizedUrl).hostname;
  return {
    id,
    ...parseCreateItem({
      title,
      description: retrieval.metadata?.description ?? null,
      imageUrl: retrieval.metadata?.imageUrl ?? null,
      sourceUrl: normalizedUrl,
    }),
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function createLinkProvenance(
  normalizedUrl: string,
  timestamp: string,
  retrieval: LinkRetrieval,
): LinkProvenance {
  const metadata = retrieval.metadata;
  if (metadata === null) {
    return {
      normalizedUrl,
      finalUrl: null,
      retrievalStatus: "failed",
      failureCode: retrieval.failureCode ?? "NETWORK_FAILURE",
      retrievedAt: timestamp,
      fieldSources: {
        title: "fallback",
        description: "unavailable",
        imageUrl: "unavailable",
      },
    };
  }
  return {
    normalizedUrl,
    finalUrl: normalizeLinkInput(metadata.finalUrl),
    retrievalStatus: "succeeded",
    failureCode: null,
    retrievedAt: timestamp,
    fieldSources: {
      title: metadata.title === null ? "fallback" : "retrieved",
      description: metadata.description === null ? "unavailable" : "retrieved",
      imageUrl: metadata.imageUrl === null ? "unavailable" : "retrieved",
    },
  };
}

function hashPayload(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function validateIdempotencyKey(key: string): void {
  if (key.trim().length === 0 || key.length > 200) {
    throw new ApplicationError(
      "VALIDATION_ERROR",
      "Idempotency key must contain 1 through 200 characters",
      "idempotency_key",
    );
  }
}

function validateLimit(limit: number): number {
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw new ApplicationError(
      "VALIDATION_ERROR",
      `Limit must be an integer from 1 through ${MAX_LIMIT}`,
      "limit",
    );
  }
  return limit;
}

function encodeCursor(cursor: ItemCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

function decodeCursor(cursor: string | null): ItemCursor | null {
  if (cursor === null) {
    return null;
  }
  try {
    const decoded: unknown = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    );
    if (
      typeof decoded === "object" &&
      decoded !== null &&
      "title" in decoded &&
      typeof decoded.title === "string" &&
      "id" in decoded &&
      typeof decoded.id === "string"
    ) {
      return { title: decoded.title, id: decoded.id };
    }
  } catch {
    // A malformed cursor is converted to the same actionable validation error below.
  }
  throw new ApplicationError(
    "VALIDATION_ERROR",
    "Cursor is invalid; restart pagination without a cursor",
    "cursor",
  );
}
