import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import {
  ApplicationError,
  type ItemService,
} from "../../application/item-service";
import { createItemSchema, itemPatchSchema } from "../../domain/wishlist-item";
import {
  buildDashboard,
  DASHBOARD_DESCRIPTION,
  PAGE_TYPE,
  PAGE_URI,
  readDashboardPage,
  summarizeDashboard,
} from "./dashboard";
import { buildHistory, HISTORY_DESCRIPTION, HISTORY_SUMMARY } from "./history";
import { identity, instructions } from "./identity";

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
    { name: "shoppin-goblin", version: "0.1.0", ...identity },
    { instructions, maxToolInputElements: 200 },
  );

  server.registerTool(
    "create_item",
    {
      title: "Add to the wishlist",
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
    "get_item",
    {
      title: "Open a wishlist item",
      description: "Get one wishlist item by its stable ID",
      inputSchema: z.strictObject({ id: idSchema }),
      annotations: readAnnotations,
    },
    ({ id }) => execute(() => options.service.get(id)),
  );

  server.registerTool(
    "update_item",
    {
      title: "Edit a wishlist item",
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
      title: "Archive a wishlist item",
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
      title: "Delete a wishlist item",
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
      title: "Browse the wishlist",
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

  registerDashboard(server, options.service);
  registerHistory(server, options.service);

  return server;
}

/** The dashboard tool, and the page an MCP Apps chat draws its result with. */
function registerDashboard(server: McpServer, service: ItemService): void {
  server.registerTool(
    "shoppin_show_dashboard",
    {
      title: "Show the dashboard",
      description: DASHBOARD_DESCRIPTION,
      inputSchema: z.strictObject({}),
      annotations: readAnnotations,
      _meta: { ui: { resourceUri: PAGE_URI } },
    },
    () => showDashboard(service),
  );

  const pageMeta = { ui: { prefersBorder: false } };
  server.registerResource(
    "shoppin-dashboard",
    PAGE_URI,
    {
      title: "Shoppin' dashboard",
      description: "Draws the card that shoppin_show_dashboard returns.",
      mimeType: PAGE_TYPE,
      _meta: pageMeta,
    },
    () => ({
      contents: [
        {
          uri: PAGE_URI,
          mimeType: PAGE_TYPE,
          text: readDashboardPage(),
          _meta: pageMeta,
        },
      ],
    }),
  );
}

/** The history tool, which only the page calls. */
function registerHistory(server: McpServer, service: ItemService): void {
  server.registerTool(
    "shoppin_show_history",
    {
      title: "Show the history",
      description: HISTORY_DESCRIPTION,
      inputSchema: z.strictObject({}),
      annotations: readAnnotations,
      _meta: { ui: { visibility: ["app"] } },
    },
    () => showHistory(service),
  );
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

/** The page reads the dashboard object itself, so it goes out unwrapped. */
function showDashboard(service: ItemService) {
  try {
    const counts = service.countByStatus().data;
    return {
      content: [{ type: "text" as const, text: summarizeDashboard(counts) }],
      structuredContent: buildDashboard(counts),
    };
  } catch (error) {
    return failure(error);
  }
}

/** Like the dashboard, the history goes out unwrapped. */
function showHistory(service: ItemService) {
  try {
    return {
      content: [{ type: "text" as const, text: HISTORY_SUMMARY }],
      structuredContent: buildHistory(service.listSettled().data),
    };
  } catch (error) {
    return failure(error);
  }
}

function execute(work: () => object) {
  try {
    const result = toRecord(work());
    return {
      content: [{ type: "text" as const, text: JSON.stringify(result) }],
      structuredContent: result,
    };
  } catch (error) {
    return failure(error);
  }
}

function failure(error: unknown) {
  const safeError = toSafeError(error);
  return {
    isError: true,
    content: [{ type: "text" as const, text: JSON.stringify(safeError) }],
    structuredContent: safeError,
  };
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
