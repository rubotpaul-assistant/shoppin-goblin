import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";

import {
  defaultDatabasePath,
  runMcpServer,
} from "../../../src/presentation/mcp/main";

describe("MCP application data configuration", () => {
  it("honors an explicit database path", () => {
    expect(
      defaultDatabasePath(
        { SHOPPIN_GOBLIN_DATABASE_PATH: "/tmp/custom.sqlite" },
        "linux",
      ),
    ).toBe("/tmp/custom.sqlite");
  });

  it("uses XDG application data on Linux", () => {
    expect(defaultDatabasePath({ XDG_DATA_HOME: "/data" }, "linux")).toBe(
      "/data/shoppin-goblin/shopping.sqlite",
    );
  });

  it("uses local application data on Windows", () => {
    expect(defaultDatabasePath({ LOCALAPPDATA: "C:\\Data" }, "win32")).toBe(
      "C:\\Data/ShoppinGoblin/shopping.sqlite",
    );
  });

  it("uses the standard macOS application support directory", () => {
    expect(defaultDatabasePath({}, "darwin")).toContain(
      "/Library/Application Support/ShoppinGoblin/shopping.sqlite",
    );
  });

  it("starts the production server over an injected official transport", async () => {
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "main-test", version: "1.0.0" });
    const serverPromise = runMcpServer(
      { SHOPPIN_GOBLIN_DATABASE_PATH: ":memory:" },
      serverTransport,
    );
    await client.connect(clientTransport);
    const server = await serverPromise;

    expect((await client.listTools()).tools).toHaveLength(6);

    await client.close();
    await server.close();
  });
});
