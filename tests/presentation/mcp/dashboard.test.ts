import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { StatusCounts } from "../../../src/application/item-repository";
import { ItemService } from "../../../src/application/item-service";
import type { ItemStatus } from "../../../src/domain/wishlist-item";
import { openDatabase } from "../../../src/infrastructure/database";
import { SqliteItemRepository } from "../../../src/infrastructure/sqlite-item-repository";
import {
  buildDashboard,
  readDashboardPage,
  summarizeDashboard,
} from "../../../src/presentation/mcp/dashboard";
import { buildMcpServer } from "../../../src/presentation/mcp/server";

// The page is built in Geoffe-Ga/geoffe-gallinger (workshop-dashboard/). Copy a
// new build here and update this hash together; don't edit the copy.
const PAGE_SHA256 =
  "9fae018929c341a2fabf4a02f284f8ec6d40305fc9ad82144b97863f2daad4fa";
const LINK = "https://geoffe-gallinger.com/workshop/shoppin-goblin/dashboard/";
const URI = "ui://shoppin-goblin/dashboard.html";
const TOOL = "shoppin_show_dashboard";
const ACTION = {
  label: "Add something",
  say: "I'd like to add something to my wishlist.",
};
const EMPTY = {
  version: 1,
  goblin: "shoppin",
  empty: true,
  main: null,
  line: "Nothing on the list yet",
  bubbles: [],
  action: ACTION,
  link: LINK,
};

describe("the dashboard's numbers", () => {
  it("counts what is still being decided", () => {
    const counts = countsOf({
      considering: 2,
      researching: 1,
      waiting: 2,
      ready: 1,
      purchased: 7,
      rejected: 8,
      archived: 9,
    });

    expect(buildDashboard(counts)).toEqual({
      version: 1,
      goblin: "shoppin",
      empty: false,
      main: { value: "6", label: "on the list" },
      line: "One is ready to decide",
      bubbles: [
        { glyph: "think", value: "3", label: "thinking" },
        { glyph: "wait", value: "2", label: "waiting" },
        { glyph: "bag", value: "1", label: "ready" },
      ],
      action: ACTION,
      link: LINK,
    });
    expect(summarizeDashboard(counts)).toBe(
      `6 things on the list, 1 ready to decide. Dashboard: ${LINK}`,
    );
  });

  it("shows a calm empty list, even beside settled items", () => {
    for (const counts of [
      countsOf({}),
      countsOf({ purchased: 1, rejected: 2, archived: 3 }),
    ]) {
      expect(buildDashboard(counts)).toEqual(EMPTY);
      expect(summarizeDashboard(counts)).toBe(
        `Nothing on the list yet. Dashboard: ${LINK}`,
      );
    }
  });

  it.each([
    [
      { waiting: 1 },
      "Nothing needs deciding",
      "1 thing on the list, nothing needs deciding.",
    ],
    [
      { ready: 2 },
      "2 are ready to decide",
      "2 things on the list, 2 ready to decide.",
    ],
    [
      { ready: 12_345 },
      "12,345 are ready to decide",
      "12,345 things on the list, 12,345 ready to decide.",
    ],
  ])("words %o plainly and briefly", (some, line, sentence) => {
    const counts = countsOf(some);

    expect(buildDashboard(counts).line).toBe(line);
    expect(line.length).toBeLessThanOrEqual(30);
    expect(summarizeDashboard(counts)).toBe(`${sentence} Dashboard: ${LINK}`);
  });
});

describe("the dashboard page", () => {
  it("is an unedited copy, the same in every goblin", () => {
    const hash = createHash("sha256").update(readDashboardPage()).digest("hex");

    expect(hash).toBe(PAGE_SHA256);
  });

  // A folder that COPY makes gets the same --chmod as the file, and one without
  // its execute bit can't be entered. See docs/rca.
  it("is copied into a folder the service may open", () => {
    const dockerfile = readFileSync("Dockerfile", "utf8");
    const copies = dockerfile
      .split("\n")
      .filter((line) => /^COPY .*goblin-dashboard\.html /u.test(line));

    expect(copies).toHaveLength(1);
    expect(copies[0]).not.toContain("--chmod");
  });
});

describe("the dashboard tool", () => {
  let database: ReturnType<typeof openDatabase>;
  let service: ItemService;
  let client: Client;
  let server: ReturnType<typeof buildMcpServer>;

  beforeEach(async () => {
    database = openDatabase(":memory:");
    service = new ItemService(new SqliteItemRepository(database));
    server = buildMcpServer({ service });
    client = new Client({ name: "dashboard-test", version: "1.0.0" });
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

  it("leads a chat from the tool to the page that draws it", async () => {
    const { tools } = await client.listTools();
    const tool = tools.find(({ name }) => name === TOOL);
    expect(tool).toMatchObject({
      title: "Show the dashboard",
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: URI } },
    });
    expect(tool?.description).toContain("Never use it to encourage buying.");
    expect(tool?.inputSchema.required ?? []).toEqual([]);
    expect(client.getInstructions()).toContain(TOOL);

    const { resources } = await client.listResources();
    expect(resources.map(({ uri }) => uri)).toEqual([URI]);
    const { contents } = await client.readResource({ uri: URI });
    expect(contents).toEqual([
      {
        uri: URI,
        mimeType: "text/html;profile=mcp-app",
        text: readDashboardPage(),
        _meta: { ui: { prefersBorder: false } },
      },
    ]);
  });

  it("shows an empty list to someone new", async () => {
    const result = await client.callTool({ name: TOOL });

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual(EMPTY);
  });

  it("counts past the first page and writes nothing", async () => {
    const statuses = ["researching", "waiting", "ready", "rejected"] as const;
    for (let index = 0; index < 240; index += 1) {
      const status = statuses[index % statuses.length];
      service.create({ title: `Thing ${index}`, status }, `create-${index}`);
    }
    const before = everything();

    const result = await client.callTool({ name: TOOL });

    expect(result.structuredContent).toMatchObject({
      main: { value: "180" },
      bubbles: [{ value: "60" }, { value: "60" }, { value: "60" }],
    });
    expect(result.content).toEqual([
      {
        type: "text",
        text: `180 things on the list, 60 ready to decide. Dashboard: ${LINK}`,
      },
    ]);
    expect(everything()).toEqual(before);
  });

  it("never carries anything written about an item", async () => {
    service.create(
      {
        title: `Secret title ${"X".repeat(5_000)}`,
        description: "Secret reason",
        category: "Secret category",
        sourceUrl: "https://shop.example/secret",
        imageUrl: "https://shop.example/secret.png",
        notes: "Secret note",
        tags: ["Secret tag"],
      },
      "secret-create",
    );

    const result = await client.callTool({ name: TOOL });

    expect(result.structuredContent).toMatchObject({ main: { value: "1" } });
    expect(JSON.stringify(result)).not.toMatch(/secret|shop\.example|XX/iu);
  });

  it("returns the usual safe error when the wishlist can't be read", async () => {
    database.exec("DROP TABLE wishlist_items");

    const result = await client.callTool({ name: TOOL });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      ok: false,
      error: { code: "INTEGRATION_UNAVAILABLE" },
    });
    expect(JSON.stringify(result)).not.toContain("wishlist_items");
  });

  function everything() {
    return ["wishlist_items", "idempotency_receipts"].map((table) =>
      database.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all(),
    );
  }
});

function countsOf(some: Partial<Record<ItemStatus, number>>): StatusCounts {
  return {
    considering: 0,
    researching: 0,
    waiting: 0,
    ready: 0,
    purchased: 0,
    rejected: 0,
    archived: 0,
    ...some,
  };
}
