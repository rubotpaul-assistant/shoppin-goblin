import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  getDefaultEnvironment,
  StdioClientTransport,
} from "@modelcontextprotocol/sdk/client/stdio.js";
import { expect, test } from "@playwright/test";

interface ItemEnvelope {
  readonly ok: true;
  readonly replayed?: true;
  readonly data: {
    readonly id: string;
    readonly title?: string;
    readonly notes?: string | null;
    readonly status?: string;
    readonly deleted?: true;
  };
}

test("runs the item lifecycle and concurrent idempotency over spawned stdio", async () => {
  const directory = mkdtempSync(join(tmpdir(), "shoppin-mcp-e2e-"));
  const databasePath = join(directory, "shopping.sqlite");
  const clients: Client[] = [];

  try {
    clients.push(
      ...(await Promise.all([
        connectClient(databasePath, "stdio-one"),
        connectClient(databasePath, "stdio-two"),
      ])),
    );
    const tools = await clients[0].listTools();
    expect(tools.tools.map((tool) => tool.name).sort()).toEqual([
      "archive_item",
      "create_item",
      "delete_item",
      "get_item",
      "list_items",
      "shopping_save_link",
      "update_item",
    ]);

    const savedLink = await clients[0].callTool({
      name: "shopping_save_link",
      arguments: {
        idempotencyKey: "stdio-save-link",
        link: { sourceUrl: "http://127.0.0.1/private" },
      },
    });
    expect(savedLink.structuredContent).toMatchObject({
      ok: true,
      data: {
        title: "127.0.0.1",
        description: null,
        imageUrl: null,
        linkProvenance: {
          retrievalStatus: "failed",
          failureCode: "BLOCKED_ADDRESS",
        },
      },
    });

    const createArguments = {
      idempotencyKey: "concurrent-create",
      item: { title: "Camp chair", notes: "Private packing note" },
    };
    const concurrentResults = await Promise.all(
      clients.map((client) =>
        client.callTool({ name: "create_item", arguments: createArguments }),
      ),
    );
    const created = concurrentResults.map(readEnvelope);
    expect(created[0].data.id).toBe(created[1].data.id);
    expect(created.filter((result) => result.replayed === true)).toHaveLength(
      1,
    );

    const itemId = created[0].data.id;
    const retrieved = readEnvelope(
      await clients[0].callTool({
        name: "get_item",
        arguments: { id: itemId },
      }),
    );
    expect(retrieved.data.title).toBe("Camp chair");

    const updated = readEnvelope(
      await clients[0].callTool({
        name: "update_item",
        arguments: {
          id: itemId,
          idempotencyKey: "stdio-update",
          patch: { notes: "Still private" },
        },
      }),
    );
    expect(updated.data.notes).toBe("Still private");

    const listed = await clients[0].callTool({
      name: "list_items",
      arguments: { limit: 10 },
    });
    expect(JSON.stringify(listed.structuredContent)).toContain(itemId);

    const archived = readEnvelope(
      await clients[0].callTool({
        name: "archive_item",
        arguments: { id: itemId, idempotencyKey: "stdio-archive" },
      }),
    );
    expect(archived.data.status).toBe("archived");

    const mismatch = await clients[1].callTool({
      name: "create_item",
      arguments: {
        idempotencyKey: "concurrent-create",
        item: { title: "Changed payload" },
      },
    });
    expect(mismatch.isError).toBe(true);
    expect(mismatch.structuredContent).toMatchObject({
      error: { code: "CONFLICT", field: "idempotency_key" },
    });

    const deleted = readEnvelope(
      await clients[0].callTool({
        name: "delete_item",
        arguments: { id: itemId, idempotencyKey: "stdio-delete" },
      }),
    );
    expect(deleted.data).toEqual({ id: itemId, deleted: true });

    const replayAfterDeletion = readEnvelope(
      await clients[1].callTool({
        name: "create_item",
        arguments: createArguments,
      }),
    );
    expect(replayAfterDeletion).toEqual({
      ok: true,
      replayed: true,
      data: { id: itemId, deleted: true },
    });
    expect(JSON.stringify(replayAfterDeletion)).not.toContain(
      "Private packing",
    );
  } finally {
    await Promise.allSettled(clients.map((client) => client.close()));
    rmSync(directory, { recursive: true, force: true });
  }
});

async function connectClient(
  databasePath: string,
  name: string,
): Promise<Client> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [resolve("dist/presentation/mcp/main.js")],
    env: {
      ...getDefaultEnvironment(),
      SHOPPIN_GOBLIN_DATABASE_PATH: databasePath,
    },
    stderr: "pipe",
  });
  const client = new Client({ name, version: "1.0.0" });
  await client.connect(transport);
  return client;
}

function readEnvelope(result: unknown): ItemEnvelope {
  if (!isRecord(result) || !isRecord(result.structuredContent)) {
    throw new Error("Expected structured MCP content");
  }
  return result.structuredContent as unknown as ItemEnvelope;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
