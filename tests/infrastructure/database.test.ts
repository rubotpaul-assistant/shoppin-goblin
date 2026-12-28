import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { openDatabase } from "../../src/infrastructure/database";

describe("opening the database file", () => {
  let directory: string;
  let path: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "shoppin-database-"));
    path = join(directory, "shopping.sqlite");
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it("writes ahead, so two servers can share it", () => {
    const database = openDatabase(path);
    const mode = database.prepare("PRAGMA journal_mode").get();
    database.close();
    expect(mode).toEqual({ journal_mode: "wal" });
  });

  it("tries again while another server is setting it up, and then says so", () => {
    const other = new DatabaseSync(path);
    other.exec("BEGIN EXCLUSIVE; CREATE TABLE started (id INTEGER)");
    const began = Date.now();
    expect(() => openDatabase(path)).toThrow(/locked/u);
    expect(Date.now() - began).toBeGreaterThan(4000);
    other.exec("ROLLBACK");
    other.close();
  }, 20_000);

  it("stops at once on a file that isn't a database", () => {
    writeFileSync(path, "a shopping list on paper, long enough to be read");
    expect(() => openDatabase(path)).toThrow(/not a database/u);
  });
});
