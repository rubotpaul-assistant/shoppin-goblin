import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ItemService } from "../../../src/application/item-service";
import { openDatabase } from "../../../src/infrastructure/database";
import { FixtureLinkMetadataRetriever } from "../../../src/infrastructure/fixture-link-metadata-retriever";
import { SqliteItemRepository } from "../../../src/infrastructure/sqlite-item-repository";
import { buildMcpServer } from "../../../src/presentation/mcp/server";

const TOOL_NAMES = [
  "shopping_save_link",
  "create_item",
  "get_item",
  "update_item",
  "archive_item",
  "delete_item",
  "list_items",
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
      linkMetadataRetriever: new FixtureLinkMetadataRetriever({
        "https://merchant.test/item": {
          title: "Merchant item",
          description: null,
          imageUrl: null,
        },
      }),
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

  it("discovers complete schemas and safety annotations", async () => {
    const response = await client.listTools();

    expect(response.tools.map((tool) => tool.name).sort()).toEqual(
      [...TOOL_NAMES].sort(),
    );
    for (const tool of response.tools) {
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.annotations?.readOnlyHint).toBe(
        tool.name === "get_item" || tool.name === "list_items",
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

  it("saves a link through shopping_save_link with provenance", async () => {
    const result = await client.callTool({
      name: "shopping_save_link",
      arguments: {
        idempotencyKey: "save-link",
        link: { sourceUrl: "https://merchant.test/item" },
      },
    });

    expect(result.structuredContent).toMatchObject({
      ok: true,
      data: {
        title: "Merchant item",
        sourceUrl: "https://merchant.test/item",
        linkProvenance: { retrievalStatus: "succeeded" },
      },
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
