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
  {
    version: 2,
    name: "link_ingestion_provenance",
    sql: `
      CREATE TABLE link_ingestions (
        item_id TEXT PRIMARY KEY REFERENCES wishlist_items(id) ON DELETE CASCADE,
        normalized_url TEXT NOT NULL UNIQUE,
        final_url TEXT,
        retrieval_status TEXT NOT NULL CHECK(retrieval_status IN ('succeeded', 'failed')),
        failure_code TEXT CHECK(failure_code IN (
          'BLOCKED_ADDRESS', 'BODY_TOO_LARGE', 'INVALID_CONTENT',
          'INVALID_REDIRECT', 'NETWORK_FAILURE', 'RESPONSE_STATUS',
          'TIMEOUT', 'TOO_MANY_REDIRECTS'
        )),
        retrieved_at TEXT NOT NULL,
        title_source TEXT NOT NULL CHECK(title_source IN ('retrieved', 'fallback', 'unavailable')),
        description_source TEXT NOT NULL CHECK(description_source IN ('retrieved', 'fallback', 'unavailable')),
        image_url_source TEXT NOT NULL CHECK(image_url_source IN ('retrieved', 'fallback', 'unavailable')),
        CHECK(
          (retrieval_status = 'succeeded' AND failure_code IS NULL AND final_url IS NOT NULL)
          OR
          (retrieval_status = 'failed' AND failure_code IS NOT NULL AND final_url IS NULL)
        )
      ) STRICT;

      CREATE INDEX link_ingestions_item ON link_ingestions(item_id);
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
    database.exec("PRAGMA journal_mode = WAL");
  }
  migrate(database);
  return database;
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
