import { describe, expect, it, vi } from "vitest";

describe("main", () => {
  it("writes the greeting", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await import("../src/index");

    expect(log).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith("Hello from shoppin-goblin!");
    log.mockRestore();
  });
});
