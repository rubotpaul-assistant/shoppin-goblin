import { describe, expect, it } from "vitest";

import {
  parseCreateItem,
  parseItemPatch,
} from "../../src/domain/wishlist-item";

describe("wishlist item validation", () => {
  it("applies documented defaults without inventing optional values", () => {
    expect(parseCreateItem({ title: "  Running shoes  " })).toEqual({
      title: "Running shoes",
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
    });
  });

  it.each([true, 1.5, -1, 5])(
    "rejects invalid ratings atomically: %j",
    (rating) => {
      expect(() =>
        parseCreateItem({ title: "Shoes", personalRating: rating }),
      ).toThrow(/rating/i);
    },
  );

  it("rejects unknown fields", () => {
    expect(() => parseCreateItem({ title: "Shoes", surprise: "no" })).toThrow(
      /unrecognized/i,
    );
  });

  it("distinguishes omitted patch fields from explicit null", () => {
    expect(parseItemPatch({ personalRating: null })).toEqual({
      personalRating: null,
    });
    expect(parseItemPatch({})).toEqual({});
  });

  it("forbids direct transition to purchased", () => {
    expect(() => parseItemPatch({ status: "purchased" })).toThrow(
      /purchase records are unavailable/i,
    );
  });

  it("forbids creating an item as purchased", () => {
    expect(() =>
      parseCreateItem({ title: "Shoes", status: "purchased" }),
    ).toThrow(/purchase records are unavailable/i);
  });
});
