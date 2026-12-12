import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { expect, test } from "@playwright/test";

import { ItemService } from "../../src/application/item-service";
import { openDatabase } from "../../src/infrastructure/database";
import { SqliteItemRepository } from "../../src/infrastructure/sqlite-item-repository";
import { buildHttpApp } from "../../src/presentation/http/app";

for (const width of [375, 1280]) {
  test(`browser and assistant share independent edits at ${width}px`, async ({
    page,
  }) => {
    const directory = mkdtempSync(join(tmpdir(), "shoppin-shared-"));
    const databasePath = join(directory, "wishlist.sqlite");
    const database = openDatabase(databasePath);
    const app = buildHttpApp({
      service: new ItemService(new SqliteItemRepository(database)),
      staticRoot: resolve("dist/web"),
    });
    const client = new Client({ name: "wishlist-test", version: "1" });
    try {
      const url = await app.listen({ host: "127.0.0.1", port: 0 });
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [resolve("dist/presentation/mcp/main.js")],
          env: { SHOPPIN_GOBLIN_DATABASE_PATH: databasePath },
          stderr: "ignore",
        }),
      );
      const original = "X".repeat(180);
      const created = await client.callTool({
        name: "create_item",
        arguments: { idempotencyKey: "create", item: { title: original } },
      });
      const { id } = (created.structuredContent as { data: { id: string } })
        .data;
      await page.setViewportSize({ width, height: 800 });
      await page.goto(url);
      await expect(page.getByRole("heading", { name: original })).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(width);
      await page.getByRole("button", { name: `Edit ${original}` }).click();
      const title = page.getByLabel(/Title/u);
      await expect(title).toBeFocused();
      await expect(title).toBeInViewport();
      await client.callTool({
        name: "update_item",
        arguments: {
          id,
          idempotencyKey: "change-note",
          patch: { notes: "Edited in the assistant" },
        },
      });
      await title.fill("Lighter camp chair");
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(
        page.getByRole("heading", { name: "Lighter camp chair" }),
      ).toBeVisible();
      const retrieved = await client.callTool({
        name: "get_item",
        arguments: { id },
      });
      expect(retrieved.structuredContent).toMatchObject({
        data: {
          title: "Lighter camp chair",
          notes: "Edited in the assistant",
        },
      });
      await client.callTool({
        name: "delete_item",
        arguments: { id, idempotencyKey: "delete" },
      });
      await page
        .getByRole("button", { name: "Archive Lighter camp chair" })
        .click();
      await expect(page.getByRole("alert")).toContainText(
        "deleted by another client",
      );
      await expect(page.getByText("Room for one good idea")).toBeVisible();
    } finally {
      await client.close();
      await app.close();
      database.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
}
