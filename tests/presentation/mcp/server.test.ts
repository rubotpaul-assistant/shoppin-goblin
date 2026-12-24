import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ItemService } from "../../../src/application/item-service";
import { openDatabase } from "../../../src/infrastructure/database";
import { SqliteItemRepository } from "../../../src/infrastructure/sqlite-item-repository";
import { buildMcpServer } from "../../../src/presentation/mcp/server";

const TOOL_NAMES = [
  "create_item",
  "get_item",
  "update_item",
  "archive_item",
  "delete_item",
  "list_items",
  "shoppin_show_dashboard",
  "shoppin_show_history",
];
const READ_TOOLS = [
  "get_item",
  "list_items",
  "shoppin_show_dashboard",
  "shoppin_show_history",
];

describe("wishlist item MCP server", () => {
  let database: ReturnType<typeof openDatabase>;
  let client: Client;
  let server: ReturnType<typeof buildMcpServer>;

  beforeEach(async () => {
    database = openDatabase(":memory:");
    const service = new ItemService(new SqliteItemRepository(database), {
      createId: () => "item_01HZZZZZZZZZZZZZZZZZZZZZZZ",
      now: () => new Date("2026-12-09T06:00:00.000Z"),
    });
    server = buildMcpServer({ service });
    client = new Client({ name: "shoppin-goblin-test", version: "1.0.0" });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);
  });

  afterEach(async () => {
    await client.close();
    await server.close();
    database.close();
  });

  it("introduces itself with an icon Claude can use and titled tools", async () => {
    const info = client.getServerVersion()!;
    expect(info.title).toBe("Shoppin' Goblin");
    expect(info.description).toBeTruthy();
    expect(client.getInstructions()).toContain("Shoppin' Goblin");
    // Claude's limits: one inline PNG, 64 to 128 px, under 10 KB, in a serverInfo
    // under about 16,000 characters.
    const icon = info.icons?.[0];
    const png = Buffer.from(
      icon?.src.replace("data:image/png;base64,", "") ?? "",
      "base64",
    );
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([128, 128]);
    expect(png.length).toBeLessThan(10_000);
    expect(JSON.stringify(info).length).toBeLessThan(16_000);
    const { tools } = await client.listTools();
    expect(tools.filter((tool) => !tool.title)).toEqual([]);
  });

  it("discovers complete schemas and safety annotations", async () => {
    const response = await client.listTools();

    expect(response.tools.map((tool) => tool.name).sort()).toEqual(
      [...TOOL_NAMES].sort(),
    );
    for (const tool of response.tools) {
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.annotations?.readOnlyHint).toBe(
        READ_TOOLS.includes(tool.name),
      );
      expect(tool.annotations?.destructiveHint).toBe(
        tool.name === "delete_item",
      );
    }
  });

  it("runs the item lifecycle through the official SDK transport", async () => {
    const created = await client.callTool({
      name: "create_item",
      arguments: {
        idempotencyKey: "create",
        item: { title: "  Camp chair  ", personalRating: 0 },
      },
    });
    const createdBody = created.structuredContent as {
      data: { id: string; title: string; personalRating: number };
    };

    const updated = await client.callTool({
      name: "update_item",
      arguments: {
        id: createdBody.data.id,
        idempotencyKey: "update",
        patch: { notes: "packs small" },
      },
    });
    const listed = await client.callTool({
      name: "list_items",
      arguments: { limit: 10 },
    });
    const archived = await client.callTool({
      name: "archive_item",
      arguments: { id: createdBody.data.id, idempotencyKey: "archive" },
    });
    const deleted = await client.callTool({
      name: "delete_item",
      arguments: { id: createdBody.data.id, idempotencyKey: "delete" },
    });

    expect(createdBody.data).toMatchObject({
      title: "Camp chair",
      personalRating: 0,
    });
    expect(updated.structuredContent).toMatchObject({
      data: { notes: "packs small" },
    });
    expect(listed.structuredContent).toMatchObject({
      data: { items: [{ id: createdBody.data.id }] },
    });
    expect(archived.structuredContent).toMatchObject({
      data: { status: "archived" },
    });
    expect(deleted.structuredContent).toEqual({
      ok: true,
      data: { id: createdBody.data.id, deleted: true },
    });
  });

  it("returns content-safe tool errors for invalid private input", async () => {
    const result = await client.callTool({
      name: "create_item",
      arguments: {
        idempotencyKey: "invalid",
        item: {
          title: "Private title",
          notes: "do not expose this private note",
          personalRating: true,
        },
      },
    });

    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).not.toContain("do not expose");
  });

  it("returns an actionable not-found error without internal details", async () => {
    const result = await client.callTool({
      name: "get_item",
      arguments: { id: "missing" },
    });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: { code: "NOT_FOUND", field: "id" },
    });
  });
});
