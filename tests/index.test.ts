import { describe, expect, it } from "vitest";

import { ITEM_PRIORITIES, ItemService, parseCreateItem } from "../src/index";

describe("public package entry point", () => {
  it("exports the item lifecycle contract without runtime side effects", () => {
    expect(ITEM_PRIORITIES).toEqual(["low", "normal", "high"]);
    expect(parseCreateItem({ title: "Camp chair" }).title).toBe("Camp chair");
    expect(ItemService).toBeTypeOf("function");
  });
});
