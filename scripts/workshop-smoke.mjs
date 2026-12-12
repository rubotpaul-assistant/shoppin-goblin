import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { test } from "node:test";
import { fileURLToPath, URL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const entry = fileURLToPath(new URL("../dist/presentation/mcp/workshop.js", import.meta.url));

test("Workshop entry point requires a gateway-selected data directory", () => {
  for (const directory of ["", "relative"]) {
    const child = spawnSync(process.execPath, [entry], {
      env: { WORKSHOP_DATA_DIR: directory },
      encoding: "utf8",
    });
    assert.equal(child.status, 1);
    assert.match(child.stderr, /absolute WORKSHOP_DATA_DIR/);
  }
});

test("two testers can reconnect to independent stores over stdio", async () => {
  const root = mkdtempSync(join(tmpdir(), "shoppin-workshop-"));
  const a = join(root, "first");
  const b = join(root, "second");
  mkdirSync(a);
  mkdirSync(b);
  async function call(directory, name, args) {
    const client = new Client({ name: "workshop-check", version: "1" });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [entry],
      env: { WORKSHOP_DATA_DIR: directory },
      stderr: "ignore",
    });
    try {
      await client.connect(transport);
      const result = await client.callTool({ name, arguments: args });
      assert.ok(!result.isError);
      return JSON.stringify(result.structuredContent);
    } finally {
      await client.close();
    }
  }
  try {
    await call(a, "create_item", { item: { title: "Sentinel" }, idempotencyKey: "test" });
    assert.doesNotMatch(await call(b, "list_items", {}), /Sentinel/);
    assert.match(await call(a, "list_items", {}), /Sentinel/);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
