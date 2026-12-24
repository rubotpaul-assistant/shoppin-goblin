import type { ItemStatus, WishlistItem } from "../domain/wishlist-item";

export interface IdempotencyReceipt {
  readonly operation: string;
  readonly key: string;
  readonly payloadHash: string;
  readonly resourceId: string;
  readonly deletedAt: string | null;
}

export interface ItemListQuery {
  readonly includeArchived: boolean;
  readonly limit: number;
  readonly afterTitle: string | null;
  readonly afterId: string | null;
}

export interface ItemListPage {
  readonly items: WishlistItem[];
  readonly hasMore: boolean;
}

/** How many items have each status, zeros and archived items included. */
export type StatusCounts = Readonly<Record<ItemStatus, number>>;

export interface ItemRepository {
  transaction<Result>(work: () => Result): Result;
  findItem(id: string): WishlistItem | null;
  insertItem(item: WishlistItem): void;
  replaceItem(item: WishlistItem): void;
  removeItem(id: string): boolean;
  listItems(query: ItemListQuery): ItemListPage;
  countByStatus(): StatusCounts;
  findReceipt(operation: string, key: string): IdempotencyReceipt | null;
  insertReceipt(receipt: IdempotencyReceipt): void;
  markResourceReceiptsDeleted(resourceId: string, deletedAt: string): void;
}
