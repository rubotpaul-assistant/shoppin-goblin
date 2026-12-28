import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

interface Migration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
}

const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "wishlist_items_and_idempotency",
    sql: `
      CREATE TABLE wishlist_items (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL CHECK(length(trim(title)) > 0),
        description TEXT,
        category TEXT,
        image_url TEXT,
        source_url TEXT,
        notes TEXT,
        desired_quantity INTEGER NOT NULL CHECK(desired_quantity >= 1),
        priority TEXT NOT NULL CHECK(priority IN ('low', 'normal', 'high')),
        personal_rating INTEGER CHECK(personal_rating BETWEEN 0 AND 4),
        tags_json TEXT NOT NULL CHECK(json_valid(tags_json)),
        status TEXT NOT NULL CHECK(status IN (
          'considering', 'researching', 'waiting', 'ready',
          'purchased', 'rejected', 'archived'
        )),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      ) STRICT;

      CREATE INDEX wishlist_items_order
        ON wishlist_items(title COLLATE NOCASE, id);

      CREATE TABLE idempotency_receipts (
        operation TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        payload_hash TEXT NOT NULL,
        resource_id TEXT NOT NULL,
        deleted_at TEXT,
        PRIMARY KEY(operation, idempotency_key)
      ) STRICT;

      CREATE INDEX idempotency_receipts_resource
        ON idempotency_receipts(resource_id);
    `,
  },
];

export function openDatabase(path: string): DatabaseSync {
  if (path !== ":memory:") {
    mkdirSync(dirname(path), { recursive: true });
  }
  const database = new DatabaseSync(path);
  database.exec("PRAGMA foreign_keys = ON");
  database.exec("PRAGMA busy_timeout = 5000");
  if (path !== ":memory:") {
    useWriteAheadLog(database);
  }
  migrate(database);
  return database;
}

/**
 * SQLite doesn't always wait its busy timeout for this one switch, so two servers
 * that open a new file together could stop one of them. The later one tries again.
 */
function useWriteAheadLog(database: DatabaseSync): void {
  const pause = new Int32Array(new SharedArrayBuffer(4));
  const deadline = Date.now() + 5000;
  for (;;) {
    try {
      database.exec("PRAGMA journal_mode = WAL");
      return;
    } catch (error) {
      if (Date.now() >= deadline || !String(error).includes("locked")) {
        throw error;
      }
      Atomics.wait(pause, 0, 0, 20);
    }
  }
}

function migrate(database: DatabaseSync): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      applied_at TEXT NOT NULL
    ) STRICT;
  `);
  for (const migration of MIGRATIONS) {
    applyMigration(database, migration);
  }
}

function applyMigration(database: DatabaseSync, migration: Migration): void {
  database.exec("BEGIN IMMEDIATE");
  try {
    const applied = database
      .prepare("SELECT 1 FROM schema_migrations WHERE version = ?")
      .get(migration.version);
    if (applied === undefined) {
      database.exec(migration.sql);
      database
        .prepare(
          "INSERT INTO schema_migrations(version, name, applied_at) VALUES (?, ?, ?)",
        )
        .run(migration.version, migration.name, new Date().toISOString());
    }
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}
