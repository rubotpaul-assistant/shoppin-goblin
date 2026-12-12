import type {
  CreateItem,
  ItemPatch,
  WishlistItem,
} from "../../domain/wishlist-item";

interface ListResult {
  readonly items: WishlistItem[];
  readonly nextCursor: string | null;
}

interface DeletionReceipt {
  readonly id: string;
  readonly deleted: true;
}

const PAGE_LIMIT = 100;

export interface ItemApi {
  list(): Promise<WishlistItem[]>;
  create(input: CreateItem): Promise<WishlistItem>;
  update(id: string, input: ItemPatch): Promise<WishlistItem>;
  archive(id: string): Promise<WishlistItem>;
  delete(id: string): Promise<void>;
}

export class ItemDeletedError extends Error {
  public constructor(public readonly itemId: string) {
    super(
      "This wishlist item was deleted by another client; the list has been refreshed.",
    );
    this.name = "ItemDeletedError";
  }
}

export class HttpItemApi implements ItemApi {
  private readonly pendingMutationKeys = new Map<string, string>();

  public async list(): Promise<WishlistItem[]> {
    const items: WishlistItem[] = [];
    let cursor: string | null = null;
    do {
      const query = new URLSearchParams({ limit: String(PAGE_LIMIT) });
      if (cursor !== null) {
        query.set("cursor", cursor);
      }
      const result = await request<ListResult>(`/api/items?${query}`);
      items.push(...result.items);
      cursor = result.nextCursor;
    } while (cursor !== null);
    return items;
  }

  public async create(input: CreateItem): Promise<WishlistItem> {
    return requireWishlistItem(
      await this.mutation<WishlistItem | DeletionReceipt>(
        "/api/items",
        "POST",
        input,
      ),
    );
  }

  public async update(id: string, input: ItemPatch): Promise<WishlistItem> {
    return requireWishlistItem(
      await this.mutation<WishlistItem | DeletionReceipt>(
        `/api/items/${encodeURIComponent(id)}`,
        "PATCH",
        input,
        id,
      ),
    );
  }

  public async archive(id: string): Promise<WishlistItem> {
    return requireWishlistItem(
      await this.mutation<WishlistItem | DeletionReceipt>(
        `/api/items/${encodeURIComponent(id)}/archive`,
        "POST",
        {},
        id,
      ),
    );
  }

  public async delete(id: string): Promise<void> {
    await this.mutation<unknown>(
      `/api/items/${encodeURIComponent(id)}`,
      "DELETE",
      undefined,
      id,
    );
  }

  private async mutation<Data>(
    path: string,
    method: "DELETE" | "PATCH" | "POST",
    body: unknown,
    itemId?: string,
  ): Promise<Data> {
    const signature = JSON.stringify([method, path, body]);
    const key =
      this.pendingMutationKeys.get(signature) ?? `ui_${crypto.randomUUID()}`;
    this.pendingMutationKeys.set(signature, key);
    const headers: Record<string, string> = { "Idempotency-Key": key };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    const result = await request<Data>(
      path,
      {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      itemId,
    );
    this.pendingMutationKeys.delete(signature);
    return result;
  }
}

function requireWishlistItem(
  result: WishlistItem | DeletionReceipt,
): WishlistItem {
  if ("deleted" in result) {
    throw new ItemDeletedError(result.id);
  }
  return result;
}

async function request<Data>(
  path: string,
  init?: RequestInit,
  itemId?: string,
): Promise<Data> {
  const response = await fetch(path, init);
  const payload: unknown = await response.json();
  if (!isRecord(payload)) {
    throw new Error("The local application returned an unreadable response.");
  }
  if (!response.ok || payload.ok !== true) {
    if (
      itemId &&
      response.status === 404 &&
      isRecord(payload.error) &&
      payload.error.code === "NOT_FOUND"
    ) {
      throw new ItemDeletedError(itemId);
    }
    throw new Error(readErrorMessage(payload));
  }
  if (!("data" in payload)) {
    throw new Error("The local application returned an incomplete response.");
  }
  return payload.data as Data;
}

function readErrorMessage(payload: Record<string, unknown>): string {
  const error = payload.error;
  if (isRecord(error) && typeof error.message === "string") {
    return error.message;
  }
  return "The local application could not complete that request.";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
