import { afterEach, describe, expect, it, vi } from "vitest";

import type { CreateItem } from "../../../src/domain/wishlist-item";
import {
  HttpItemApi,
  ItemDeletedError,
} from "../../../src/presentation/web/api";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("wishlist HTTP client", () => {
  it("lists items from a successful service envelope", async () => {
    const fetchMock = mockFetch({
      ok: true,
      data: { items: [ITEM], nextCursor: null },
    });

    const items = await new HttpItemApi().list();

    expect(items).toEqual([ITEM]);
    expect(fetchMock).toHaveBeenCalledWith("/api/items?limit=100", undefined);
  });

  it("follows every cursor so later items remain accessible", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        response({
          ok: true,
          data: { items: [ITEM], nextCursor: "next page" },
        }),
      )
      .mockResolvedValueOnce(
        response({
          ok: true,
          data: {
            items: [{ ...ITEM, id: "item_two", title: "Trail mug" }],
            nextCursor: null,
          },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const items = await new HttpItemApi().list();

    expect(items.map((item) => item.id)).toEqual(["item_one", "item_two"]);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/items?limit=100&cursor=next+page",
      undefined,
    );
  });

  it("sends create, update, archive, and delete mutations safely", async () => {
    const fetchMock = mockFetch({ ok: true, data: ITEM });
    vi.stubGlobal("crypto", { randomUUID: () => "request-id" });
    const api = new HttpItemApi();

    await api.create(CREATE_ITEM);
    await api.update("item/one", { priority: "high" });
    await api.archive("item/one");
    await api.delete("item/one");

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "/api/items",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify(CREATE_ITEM),
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": "ui_request-id",
        },
      }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/items/item%2Fone",
      expect.objectContaining({ method: "PATCH" }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      "/api/items/item%2Fone/archive",
      expect.objectContaining({ method: "POST", body: "{}" }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(4, "/api/items/item%2Fone", {
      method: "DELETE",
      body: undefined,
      headers: { "Idempotency-Key": "ui_request-id" },
    });
  });

  it("sends link ingestion through its dedicated idempotent endpoint", async () => {
    const fetchMock = mockFetch({ ok: true, data: ITEM });
    vi.stubGlobal("crypto", { randomUUID: () => "link-request" });

    await new HttpItemApi().saveLink("https://example.test/item");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/links",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ sourceUrl: "https://example.test/item" }),
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": "ui_link-request",
        },
      }),
    );
  });

  it("reuses a mutation key after response loss until the payload changes", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("Response lost"))
      .mockResolvedValueOnce(response({ ok: true, data: ITEM }))
      .mockResolvedValueOnce(response({ ok: true, data: ITEM }));
    const randomUUID = vi
      .fn()
      .mockReturnValueOnce("retry-key")
      .mockReturnValueOnce("changed-key");
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("crypto", { randomUUID });
    const api = new HttpItemApi();

    await expect(api.create(CREATE_ITEM)).rejects.toThrow("Response lost");
    await api.create(CREATE_ITEM);
    await api.create({ ...CREATE_ITEM, title: "Changed title" });

    const keys = fetchMock.mock.calls.map(
      (call) => (call[1] as RequestInit).headers as Record<string, string>,
    );
    expect(keys.map((headers) => headers["Idempotency-Key"])).toEqual([
      "ui_retry-key",
      "ui_retry-key",
      "ui_changed-key",
    ]);
    expect(randomUUID).toHaveBeenCalledTimes(2);
  });

  it("rejects deletion receipts as items and rotates the completed key", async () => {
    const fetchMock = mockFetch({
      ok: true,
      data: { id: "item_deleted", deleted: true },
    });
    const randomUUID = vi
      .fn()
      .mockReturnValueOnce("deleted-key")
      .mockReturnValueOnce("replacement-key");
    vi.stubGlobal("crypto", { randomUUID });
    const api = new HttpItemApi();

    await expect(api.create(CREATE_ITEM)).rejects.toEqual(
      new ItemDeletedError("item_deleted"),
    );
    await expect(api.create(CREATE_ITEM)).rejects.toBeInstanceOf(
      ItemDeletedError,
    );

    const keys = fetchMock.mock.calls.map(
      (call) =>
        ((call[1] as RequestInit).headers as Record<string, string>)[
          "Idempotency-Key"
        ],
    );
    expect(keys).toEqual(["ui_deleted-key", "ui_replacement-key"]);
  });

  it.each([
    ["non-object payload", "bad", "unreadable response"],
    ["missing data", { ok: true }, "incomplete response"],
    [
      "service error",
      { ok: false, error: { message: "Please use a new key." } },
      "Please use a new key.",
    ],
    ["unknown error", { ok: false, error: null }, "could not complete"],
  ])("rejects a %s", async (_name, payload, expected) => {
    mockFetch(payload);

    await expect(new HttpItemApi().list()).rejects.toThrow(expected);
  });

  it("uses the error envelope when the HTTP status fails", async () => {
    mockFetch({ ok: true, error: { message: "Request rejected." } }, false);

    await expect(new HttpItemApi().list()).rejects.toThrow("Request rejected.");
  });
});

function mockFetch(
  payload: unknown,
  responseOk = true,
): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(() => Promise.resolve(response(payload, responseOk)));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function response(payload: unknown, ok = true) {
  return {
    ok,
    json: (): Promise<unknown> => Promise.resolve(payload),
  };
}

const CREATE_ITEM: CreateItem = {
  title: "Camp chair",
  description: null,
  category: null,
  imageUrl: null,
  sourceUrl: null,
  notes: null,
  desiredQuantity: 1,
  priority: "normal",
  personalRating: null,
  tags: [],
  status: "considering",
};

const ITEM = {
  ...CREATE_ITEM,
  id: "item_one",
  createdAt: "2026-12-09T12:00:00.000Z",
  updatedAt: "2026-12-09T12:00:00.000Z",
};
