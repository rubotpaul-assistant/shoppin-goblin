import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import {
  ApplicationError,
  type ItemService,
} from "../../application/item-service";
import { createItemSchema, itemPatchSchema } from "../../domain/wishlist-item";
import { saveLinkSchema } from "../../domain/link-provenance";

const idSchema = z.string().trim().min(1).describe("Stable wishlist item ID");
const idempotencyKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .describe("Unique key for safely retrying this mutation");

export interface McpServerOptions {
  readonly service: ItemService;
}

export function buildMcpServer(options: McpServerOptions): McpServer {
  const server = new McpServer(
    { name: "shoppin-goblin", version: "0.1.0" },
    { maxToolInputElements: 200 },
  );

  server.registerTool(
    "create_item",
    {
      description: "Create a wishlist item",
      inputSchema: z.strictObject({
        idempotencyKey: idempotencyKeySchema,
        item: createItemSchema,
      }),
      annotations: mutationAnnotations(false),
    },
    ({ idempotencyKey, item }) =>
      execute(() => options.service.create(item, idempotencyKey)),
  );

  server.registerTool(
    "shopping_save_link",
    {
      description:
        "Save a product link with bounded metadata retrieval and honest provenance",
      inputSchema: z.strictObject({
        idempotencyKey: idempotencyKeySchema,
        link: saveLinkSchema,
      }),
      annotations: mutationAnnotations(false),
    },
    ({ idempotencyKey, link }) =>
      execute(() => options.service.saveLink(link, idempotencyKey)),
  );

  server.registerTool(
    "get_item",
    {
      description: "Get one wishlist item by its stable ID",
      inputSchema: z.strictObject({ id: idSchema }),
      annotations: readAnnotations,
    },
    ({ id }) => execute(() => options.service.get(id)),
  );

  server.registerTool(
    "update_item",
    {
      description: "Update fields on an existing wishlist item",
      inputSchema: z.strictObject({
        id: idSchema,
        idempotencyKey: idempotencyKeySchema,
        patch: itemPatchSchema,
      }),
      annotations: mutationAnnotations(false),
    },
    ({ id, idempotencyKey, patch }) =>
      execute(() => options.service.update(id, patch, idempotencyKey)),
  );

  server.registerTool(
    "archive_item",
    {
      description: "Archive a wishlist item without deleting it",
      inputSchema: z.strictObject({
        id: idSchema,
        idempotencyKey: idempotencyKeySchema,
      }),
      annotations: mutationAnnotations(false),
    },
    ({ id, idempotencyKey }) =>
      execute(() => options.service.archive(id, idempotencyKey)),
  );

  server.registerTool(
    "delete_item",
    {
      description: "Permanently delete a wishlist item",
      inputSchema: z.strictObject({
        id: idSchema,
        idempotencyKey: idempotencyKeySchema,
      }),
      annotations: mutationAnnotations(true),
    },
    ({ id, idempotencyKey }) =>
      execute(() => options.service.delete(id, idempotencyKey)),
  );

  server.registerTool(
    "list_items",
    {
      description: "List wishlist items in deterministic title order",
      inputSchema: z.strictObject({
        includeArchived: z.boolean().optional().default(false),
        limit: z.number().int().min(1).max(100).optional().default(50),
        cursor: z.string().min(1).nullable().optional().default(null),
      }),
      annotations: readAnnotations,
    },
    (input) => execute(() => options.service.list(input)),
  );

  return server;
}

const readAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

function mutationAnnotations(destructive: boolean) {
  return {
    readOnlyHint: false,
    destructiveHint: destructive,
    idempotentHint: true,
    openWorldHint: false,
  } as const;
}

async function execute(work: () => object | Promise<object>) {
  try {
    const result = toRecord(await work());
    return {
      content: [{ type: "text" as const, text: JSON.stringify(result) }],
      structuredContent: result,
    };
  } catch (error) {
    const safeError = toSafeError(error);
    return {
      isError: true,
      content: [{ type: "text" as const, text: JSON.stringify(safeError) }],
      structuredContent: safeError,
    };
  }
}

function toSafeError(error: unknown): Record<string, unknown> {
  if (error instanceof ApplicationError) {
    return {
      ok: false,
      error: { code: error.code, message: error.message, field: error.field },
    };
  }
  return {
    ok: false,
    error: {
      code: "INTEGRATION_UNAVAILABLE",
      message: "The local application could not complete the request",
      field: null,
    },
  };
}

function toRecord(value: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value));
}
