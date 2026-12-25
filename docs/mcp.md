# MCP stdio interface

Shoppin' Goblin exposes the wishlist lifecycle through the official Model
Context Protocol TypeScript SDK over stdio. The MCP adapter calls the same
`ItemService` used by HTTP; it does not duplicate validation or persistence.

## Start the server

```bash
npm ci
npm run --silent mcp
```

`npm run --silent mcp` builds the server and keeps stdout reserved for MCP
frames. The outer `--silent` is required because npm otherwise writes its
script banner to stdout before the transport starts. Set
`SHOPPIN_GOBLIN_DATABASE_PATH` to share an explicit SQLite file with the browser
application. Otherwise both surfaces resolve the same operating-system default
documented in the repository README.

Example client configuration after `npm run build`:

```json
{
  "mcpServers": {
    "shoppin-goblin": {
      "command": "node",
      "args": ["/absolute/path/to/shoppin-goblin/dist/presentation/mcp/main.js"]
    }
  }
}
```

## Tools

| Tool | Purpose | Safety annotation |
| --- | --- | --- |
| `create_item` | Create a validated wishlist item | idempotent mutation |
| `get_item` | Retrieve one stable item ID | read-only |
| `update_item` | Patch validated item fields | idempotent mutation |
| `archive_item` | Hide an item without deleting it | idempotent mutation |
| `delete_item` | Permanently delete an item | idempotent, destructive mutation |
| `list_items` | Deterministically page items by title and ID | read-only |
| `shoppin_show_dashboard` | Show how the wishlist stands, as counts only | read-only |
| `shoppin_show_history` | Give the dashboard page a year of items let go or put away | read-only |

`shoppin_show_dashboard` returns the dashboard object itself, without the
envelope below. Chats that support
[MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview) draw it with
the page at `ui://shoppin-goblin/dashboard.html`; others get a one-line summary
and a link.

`shoppin_show_history` also returns its object without the envelope. It is for
that page only (`_meta.ui.visibility` is `["app"]`). "Let go" is an item whose
status is `rejected`, and "put away" is one that is `archived`. Archiving
replaces the status, so an item rejected and then archived counts as put away.
It covers items last changed in the past 365 days, newest first: up to 200 with
a shortened title, and the full count in `total`. The store doesn't keep the day
of a decision, so `at` is the last change of any kind.

Every mutation requires an `idempotencyKey` containing 1–200 characters. Reuse
the same key only when retrying the same operation and payload. A key reused
with a changed payload returns `CONFLICT`.

## Envelopes

The other tools return both text and structured content using the shared
service envelope:

```json
{
  "ok": true,
  "data": {
    "id": "item_...",
    "title": "Camp chair"
  }
}
```

An exact retry includes `"replayed": true`. Errors set MCP `isError` and return
only an actionable code, message, and field:

```json
{
  "ok": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "...",
    "field": "personalRating"
  }
}
```

Unknown failures are converted to `INTEGRATION_UNAVAILABLE`; stack traces and
request payloads are not returned. Private notes must not be copied into logs or
tool errors.

## Transport acceptance

`npm run test:e2e` spawns two built MCP servers against one temporary SQLite
database. The test discovers tools, runs the lifecycle, races the same
idempotent create across processes, verifies conflict detection, and proves that
an exact replay after deletion returns only the metadata deletion receipt.
