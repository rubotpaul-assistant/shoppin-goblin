import type { LinkProvenance } from "../domain/link-provenance";
import type { WishlistItem } from "../domain/wishlist-item";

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

export interface ItemRepository {
  transaction<Result>(work: () => Result): Result;
  findItem(id: string): WishlistItem | null;
  findItemByNormalizedSourceUrl(normalizedUrl: string): WishlistItem | null;
  insertItem(item: WishlistItem): void;
  insertLinkProvenance(itemId: string, provenance: LinkProvenance): void;
  replaceItem(item: WishlistItem): void;
  removeItem(id: string): boolean;
  listItems(query: ItemListQuery): ItemListPage;
  findReceipt(operation: string, key: string): IdempotencyReceipt | null;
  insertReceipt(receipt: IdempotencyReceipt): void;
  markResourceReceiptsDeleted(resourceId: string, deletedAt: string): void;
}
