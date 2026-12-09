# Architecture decisions

## ADR-001: Node 24 built-in SQLite

Use `node:sqlite` from the current Node.js LTS runtime. The repository and CI
already target Node 24, and a runtime probe verified `DatabaseSync` support.
This satisfies the SQLite requirement without a native addon install script.
Migrations remain ordinary SQL and the persistence adapter remains replaceable.

## ADR-002: One service boundary

React calls Fastify, while Fastify and MCP call the same application service.
Validation and authorization happen at that service boundary. Domain modules
must not import HTTP, MCP, UI, or SQLite modules.

## ADR-003: Local single-user owner

The MVP has one internal owner identifier that is never accepted from tool or
HTTP arguments. HTTP binds to loopback and MCP uses stdio. The application data
directory is configurable and documented; no cloud account or synchronization
is introduced.

## ADR-004: Metadata-only idempotency receipts

Mutation retries are scoped by internal owner, operation, and idempotency key.
SQLite `BEGIN IMMEDIATE` transactions serialize the receipt check, domain write,
and receipt insert across connections. Receipts store only a SHA-256 payload
hash, operation, key, resource ID, and optional deletion timestamp. They never
retain titles, notes, URLs, or other request content.

After an item is deleted, its receipts remain as non-sensitive tombstones. An
exact replay returns `{ id, deleted: true }`; a changed payload still conflicts.
This prevents a retry from recreating a deleted private item.

## ADR-005: Item deletion cascade boundary

The foundation slice has no dependent offer, comparison, or purchase rows to
cascade. Item deletion therefore removes the item row and marks its metadata-only
idempotency receipts deleted in the same transaction.

Every later table owned exclusively by an item must declare an explicit foreign
key with `ON DELETE CASCADE`, and the slice introducing that table must add a
real deletion test. Audit or retry metadata that intentionally survives must not
contain private item content and must document its retention reason. This keeps
the eventual full deletion behavior executable instead of relying on
application-side cleanup lists.

## ADR-006: Same-origin browser development

The development command watches the Vite production bundle while Fastify serves
it on loopback. The browser therefore uses the same origin as the API in both
development and production. A permissive CORS mode is not introduced for local
convenience, so cross-origin mutation protection remains continuously exercised.
