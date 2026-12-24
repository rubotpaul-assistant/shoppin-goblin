import { readFileSync } from "node:fs";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";

import { ItemService } from "../../../src/application/item-service";
import type {
  ItemStatus,
  WishlistItem,
} from "../../../src/domain/wishlist-item";
import { openDatabase } from "../../../src/infrastructure/database";
import { SqliteItemRepository } from "../../../src/infrastructure/sqlite-item-repository";
import type { buildHistory } from "../../../src/presentation/mcp/history";
import { buildMcpServer } from "../../../src/presentation/mcp/server";

type History = ReturnType<typeof buildHistory>;

const TOOL = "shoppin_show_history";
const NOW = "2026-12-23T12:00:00.000Z";
const EMPTY = {
  version: 1,
  goblin: "shoppin",
  kind: "decided",
  sums: { let_go: 0, put_away: 0 },
  items: [],
  total: 0,
};

describe("the history tool", () => {
  const cleanup: Array<() => unknown> = [];
  afterEach(async () => {
    for (const close of cleanup.splice(0).reverse()) {
      await close();
    }
  });

  it("is a read tool that only the page is offered", async () => {
    const { client } = await connect();

    const { tools } = await client.listTools();
    const tool = tools.find(({ name }) => name === TOOL);

    expect(tool).toMatchObject({
      title: "Show the history",
      annotations: { readOnlyHint: true, destructiveHint: false },
    });
    expect(tool?._meta).toEqual({ ui: { visibility: ["app"] } });
    expect(tool?.inputSchema.properties ?? {}).toEqual({});
    expect(client.getInstructions()).not.toContain(TOOL);
  });

  it("can be called with a read-only grant, like every read tool", async () => {
    const { client } = await connect();
    const dockerfile = readFileSync("Dockerfile", "utf8");
    const allowed = /WORKSHOP_READ_TOOLS=(\S+)/u.exec(dockerfile)?.[1] ?? "";

    const { tools } = await client.listTools();
    const readOnly = tools
      .filter((tool) => tool.annotations?.readOnlyHint)
      .map(({ name }) => name);

    expect(allowed.split(",").sort()).toEqual(readOnly.sort());
    expect(readOnly).toContain(TOOL);
  });

  it("is empty for someone new, and while everything is still open", async () => {
    const { add, client, history } = await connect();
    expect(await history()).toEqual(EMPTY);

    for (const status of [
      "considering",
      "researching",
      "waiting",
      "ready",
    ] as const) {
      add(status, status);
    }

    const result = await client.callTool({ name: TOOL });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual(EMPTY);
    expect(result.content).toEqual([
      { type: "text", text: "History for the dashboard page." },
    ]);
  });

  it("lists what was let go and put away, newest change first", async () => {
    const { add, at, history, service } = await connect();
    at("2026-03-02T09:00:00.000Z");
    const kettle = add("Copper kettle");
    const lamp = add("Desk lamp");
    add("Camp chair");
    at("2026-04-10T09:00:00.000Z");
    service.update(kettle.id, { status: "rejected" }, "no-kettle");
    // Nothing settled between April and November: the gap is only a gap.
    at("2026-11-30T23:30:00.000Z");
    service.archive(lamp.id, "lamp-away");
    at(NOW);

    expect(await history()).toEqual({
      ...EMPTY,
      sums: { let_go: 1, put_away: 1 },
      items: [
        {
          title: "Desk lamp",
          how: "put away",
          at: "2026-11-30T23:30:00.000Z",
        },
        {
          title: "Copper kettle",
          how: "let go",
          at: "2026-04-10T09:00:00.000Z",
        },
      ],
      total: 2,
    });
  });

  it("follows the last change, because no day of deciding is kept", async () => {
    const { add, at, history, service } = await connect();
    at("2026-05-01T09:00:00.000Z");
    const kettle = add("Copper kettle", "rejected");
    at("2026-06-01T09:00:00.000Z");
    service.update(kettle.id, { notes: "still no" }, "edit");
    expect((await history()).items).toEqual([
      { title: "Copper kettle", how: "let go", at: "2026-06-01T09:00:00.000Z" },
    ]);

    // Archiving replaces the status, so the earlier decision is gone too.
    at("2026-07-01T09:00:00.000Z");
    service.archive(kettle.id, "away");
    expect(await history()).toMatchObject({
      sums: { let_go: 0, put_away: 1 },
      items: [{ how: "put away", at: "2026-07-01T09:00:00.000Z" }],
    });

    service.update(kettle.id, { status: "considering" }, "back");
    expect(await history()).toEqual(EMPTY);
  });

  it("covers 365 days, the first and the last moment included", async () => {
    const { add, at, history } = await connect();
    at("2025-12-23T11:59:59.999Z");
    add("Too long ago", "rejected");
    at("2025-12-23T12:00:00.000Z");
    add("Just in time", "archived");
    at(NOW);
    add("Just now", "rejected");

    const { items, sums, total } = await history();

    expect(items.map(({ title }) => title)).toEqual([
      "Just now",
      "Just in time",
    ]);
    expect(sums).toEqual({ let_go: 1, put_away: 1 });
    expect(total).toBe(2);
  });

  it("agrees with the wishlist, past the 200 it lists", async () => {
    const { add, at, client, history, service } = await connect();
    const statuses = ["rejected", "archived", "archived", "waiting"] as const;
    for (let index = 0; index < 320; index += 1) {
      at(new Date(Date.parse(NOW) - (320 - index) * 60_000).toISOString());
      add(`Thing ${index}`, statuses[index % statuses.length]);
    }
    at(NOW);

    const { items, sums, total } = await history();

    const counts = service.countByStatus().data;
    expect(sums).toEqual({ let_go: 80, put_away: 160 });
    expect(sums).toEqual({
      let_go: counts.rejected,
      put_away: counts.archived,
    });
    expect(total).toBe(240);
    const settled = (await everyItem(client))
      .filter(({ status }) => status === "rejected" || status === "archived")
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
      .map(({ status, title, updatedAt }) => ({
        title,
        how: status === "rejected" ? "let go" : "put away",
        at: updatedAt,
      }));
    expect(items).toEqual(settled.slice(0, 200));
  });

  it("orders things changed at the same moment by title", async () => {
    const { add, history } = await connect();
    for (const title of ["pan", "Bag", "Mug"]) {
      add(title, "archived");
    }

    const { items } = await history();

    expect(items.map(({ title }) => title)).toEqual(["Bag", "Mug", "pan"]);
  });

  it.each([
    ["x".repeat(48), "x".repeat(48)],
    ["x".repeat(49), `${"x".repeat(47)}…`],
    ["🪑".repeat(60), `${"🪑".repeat(47)}…`],
    [
      "A very good chair for the balcony, the garden and the lake",
      "A very good chair for the balcony, the garden…",
    ],
    ["Two\n\nlines   here", "Two lines here"],
  ])("makes the title %j fit one row", async (title, shown) => {
    const { add, history } = await connect();
    add(title, "rejected");

    expect((await history()).items[0].title).toBe(shown);
  });

  it("leaves out everything private and writes nothing", async () => {
    const { client, everything, service } = await connect();
    const saved = service.create(
      {
        title: "Copper kettle",
        description: "Secret reason",
        category: "Secret category",
        sourceUrl: "https://shop.example/secret",
        imageUrl: "https://shop.example/secret.png",
        notes: "Secret note",
        desiredQuantity: 777,
        priority: "high",
        personalRating: 4,
        tags: ["Secret tag"],
        status: "rejected",
      },
      "secret-create",
    ).data;
    const before = everything();

    const result = await client.callTool({ name: TOOL });

    expect(result.structuredContent).toEqual({
      ...EMPTY,
      sums: { let_go: 1, put_away: 0 },
      items: [{ title: "Copper kettle", how: "let go", at: NOW }],
      total: 1,
    });
    expect(JSON.stringify(result)).not.toMatch(
      /secret|shop\.example|777|high/iu,
    );
    expect(JSON.stringify(result)).not.toContain(saved.id);
    expect(JSON.stringify(result.content)).not.toContain("kettle");
    expect(everything()).toEqual(before);
  });

  it("shows each account only its own items", async () => {
    const [mine, other] = [await connect(), await connect()];
    mine.add("Copper kettle", "rejected");

    expect((await mine.history()).total).toBe(1);
    expect(await other.history()).toEqual(EMPTY);
  });

  it("returns the usual safe error when the wishlist can't be read", async () => {
    const { client, database } = await connect();
    database.exec("DROP TABLE wishlist_items");

    const result = await client.callTool({ name: TOOL });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      ok: false,
      error: { code: "INTEGRATION_UNAVAILABLE" },
    });
    expect(JSON.stringify(result)).not.toContain("wishlist_items");
  });

  async function connect() {
    let now = NOW;
    let created = 0;
    const database = openDatabase(":memory:");
    cleanup.push(() => database.close());
    const service = new ItemService(new SqliteItemRepository(database), {
      now: () => new Date(now),
    });
    const server = buildMcpServer({ service });
    const client = new Client({ name: "history-test", version: "1.0.0" });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    cleanup.push(
      () => server.close(),
      () => client.close(),
    );
    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    return {
      client,
      database,
      service,
      /** Sets the time that the next changes and reads happen at. */
      at: (instant: string): void => {
        now = instant;
      },
      add: (title: string, status: ItemStatus = "considering") => {
        created += 1;
        return service.create({ title, status }, `create-${created}`).data;
      },
      history: async (): Promise<History> => {
        const result = await client.callTool({ name: TOOL });
        return result.structuredContent as History;
      },
      everything: () =>
        ["wishlist_items", "idempotency_receipts"].map((table) =>
          database.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all(),
        ),
    };
  }
});

/** Reads the whole wishlist, page by page, with the tool a chat would use. */
async function everyItem(client: Client): Promise<WishlistItem[]> {
  const items: WishlistItem[] = [];
  let cursor: string | null = null;
  do {
    const result = await client.callTool({
      name: "list_items",
      arguments: { includeArchived: true, limit: 100, cursor },
    });
    const { data } = result.structuredContent as {
      data: { items: WishlistItem[]; nextCursor: string | null };
    };
    items.push(...data.items);
    cursor = data.nextCursor;
  } while (cursor !== null);
  return items;
}
