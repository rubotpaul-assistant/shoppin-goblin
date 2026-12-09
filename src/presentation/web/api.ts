import type {
  CreateItem,
  ItemPatch,
  WishlistItem,
} from "../../domain/wishlist-item";

interface ListResult {
  readonly items: WishlistItem[];
  readonly nextCursor: string | null;
}

export interface ItemApi {
  list(): Promise<WishlistItem[]>;
  create(input: CreateItem): Promise<WishlistItem>;
  update(id: string, input: ItemPatch): Promise<WishlistItem>;
  archive(id: string): Promise<WishlistItem>;
  delete(id: string): Promise<void>;
}

export class HttpItemApi implements ItemApi {
  public async list(): Promise<WishlistItem[]> {
    const result = await request<ListResult>("/api/items");
    return result.items;
  }

  public create(input: CreateItem): Promise<WishlistItem> {
    return mutation<WishlistItem>("/api/items", "POST", input);
  }

  public update(id: string, input: ItemPatch): Promise<WishlistItem> {
    return mutation<WishlistItem>(
      `/api/items/${encodeURIComponent(id)}`,
      "PATCH",
      input,
    );
  }

  public archive(id: string): Promise<WishlistItem> {
    return mutation<WishlistItem>(
      `/api/items/${encodeURIComponent(id)}/archive`,
      "POST",
      {},
    );
  }

  public async delete(id: string): Promise<void> {
    await mutation<unknown>(
      `/api/items/${encodeURIComponent(id)}`,
      "DELETE",
      undefined,
    );
  }
}

async function mutation<Data>(
  path: string,
  method: "DELETE" | "PATCH" | "POST",
  body: unknown,
): Promise<Data> {
  const headers: Record<string, string> = {
    "Idempotency-Key": `ui_${crypto.randomUUID()}`,
  };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  return request<Data>(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function request<Data>(path: string, init?: RequestInit): Promise<Data> {
  const response = await fetch(path, init);
  const payload: unknown = await response.json();
  if (!isRecord(payload)) {
    throw new Error("The local application returned an unreadable response.");
  }
  if (!response.ok || payload.ok !== true) {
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
