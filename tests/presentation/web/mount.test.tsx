// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";

const rootMocks = vi.hoisted(() => ({
  render: vi.fn(),
  createRoot: vi.fn(),
}));

vi.mock("react-dom/client", () => ({
  createRoot: rootMocks.createRoot,
}));

import { mountWishlist } from "../../../src/presentation/web/mount";

beforeEach(() => {
  rootMocks.render.mockReset();
  rootMocks.createRoot.mockReset();
  rootMocks.createRoot.mockReturnValue({
    render: rootMocks.render,
    unmount: vi.fn(),
  });
});

describe("wishlist browser mount", () => {
  it("mounts the application in the supplied page root", () => {
    const rootElement = document.createElement("div");

    const root = mountWishlist(rootElement);

    expect(rootMocks.createRoot).toHaveBeenCalledWith(rootElement);
    expect(rootMocks.render).toHaveBeenCalledOnce();
    expect(root).toBe(rootMocks.createRoot.mock.results[0]?.value);
  });

  it("fails clearly when the page root is missing", () => {
    expect(() => mountWishlist(null)).toThrow("could not find its page root");
  });
});
