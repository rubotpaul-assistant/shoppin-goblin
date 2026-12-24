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
  async function ask(directory, question) {
    const client = new Client({ name: "workshop-check", version: "1" });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [entry],
      cwd: directory,
      env: { WORKSHOP_DATA_DIR: directory },
      stderr: "ignore",
    });
    try {
      await client.connect(transport);
      return await question(client);
    } finally {
      await client.close();
    }
  }
  const call = (directory, name, args) =>
    ask(directory, async (client) => {
      const result = await client.callTool({ name, arguments: args });
      assert.ok(!result.isError);
      return JSON.stringify(result.structuredContent);
    });
  try {
    await call(a, "create_item", { item: { title: "Sentinel" }, idempotencyKey: "test" });
    assert.doesNotMatch(await call(b, "list_items", {}), /Sentinel/);
    assert.match(await call(a, "list_items", {}), /Sentinel/);
    // The gateway starts the server in the account's folder, so the built server
    // has to find the dashboard page from its own location.
    assert.match(await call(a, "shoppin_show_dashboard", {}), /"value":"1"/);
    const uri = "ui://shoppin-goblin/dashboard.html";
    const { contents } = await ask(a, (client) => client.readResource({ uri }));
    assert.match(contents[0].text, /^<!doctype html>/i);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
