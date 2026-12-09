import { afterEach, describe, expect, it, vi } from "vitest";

import type { CreateItem } from "../../../src/domain/wishlist-item";
import { HttpItemApi } from "../../../src/presentation/web/api";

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
    expect(fetchMock).toHaveBeenCalledWith("/api/items", undefined);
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
  const fetchMock = vi.fn(() =>
    Promise.resolve({
      ok: responseOk,
      json: (): Promise<unknown> => Promise.resolve(payload),
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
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
