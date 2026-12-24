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

/**
 * An item the person has settled, with only its title. A status keeps no date of
 * its own: updatedAt is the last change of any kind, not the day of a decision.
 */
export interface SettledItem extends Pick<WishlistItem, "title" | "updatedAt"> {
  readonly status: Extract<ItemStatus, "rejected" | "archived">;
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
  /** Settled items last changed at or after an instant, newest first. */
  listSettledSince(since: string): SettledItem[];
  findReceipt(operation: string, key: string): IdempotencyReceipt | null;
  insertReceipt(receipt: IdempotencyReceipt): void;
  markResourceReceiptsDeleted(resourceId: string, deletedAt: string): void;
}
