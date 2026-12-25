# Acceptance checklist

This checklist maps the Shoppin' Goblin specification to dependency-ordered
GitHub issues. Commands and outcomes are recorded in each issue's pull request.

| Slice | Issue | Acceptance focus |
| --- | --- | --- |
| Foundation and item lifecycle | #3 | SQLite persistence, strict validation, idempotent item CRUD, HTTP/UI/MCP parity |
| Secure link ingestion | #4 | URL normalization, SSRF-safe retrieval, provenance and honest failures |
| Offers and price history | #5 | ISO 4217 minor units, immutable observations and corrections |
| Search and staleness | #6 | Deterministic filters/pagination and configurable stale-price behavior |
| Alternatives and comparison | #7 | Safe undirected links and transparent weighted criteria |
| Purchase records | #8 | Confirmed history workflow and status invariants |
| Export/deletion/final acceptance | #9 | JSON/CSV exports, full deletion, E2E, security and documentation |

## Workshop beta scope

The shipped item lifecycle is slice #3. The six tools are `create_item`,
`get_item`, `update_item`, `archive_item`, `delete_item` and `list_items`.
A seventh, `shoppin_show_dashboard`, draws the wishlist's counts as a card.
An eighth, `shoppin_show_history`, gives the dashboard page a year of items let
go or put away.
Slices #4–9 remain open. In particular, storing a source URL records the link
without fetching prices. The beta has no purchase-record or export tools.

The Playwright suite uses real Chromium, the built browser bundle and a real
stdio MCP client sharing a temporary SQLite database. At 375 and 1280 pixels
it verifies independent simultaneous edits, stale deletion recovery, editor
focus and long-title wrapping. It also draws every goblin's sample dashboard in
a sandboxed frame, at chat and phone sizes, and keeps the pictures. The local
browser and stdio server can share a database on the same machine. The hosted
connector has its own per-tester store.

## Issue #3 requirements

- [ ] Versioned SQLite migrations persist items across restart.
- [ ] Domain validation rejects unknown fields, invalid enums, booleans,
      fractions, and out-of-range integers without partial writes.
- [ ] Stable opaque IDs and UTC `created_at`/`updated_at` timestamps are returned.
- [ ] Create, get, update, archive, delete, and deterministic list work through
      one service from HTTP, UI, and actual MCP stdio transport.
- [ ] Concurrent idempotency replay is safe; mismatched payloads conflict; a
      deleted result replays as a deletion receipt without retaining private text.
- [ ] HTTP binds to loopback, validates origins, and protects mutations against
      cross-origin requests.
- [ ] Notes are absent from logs, URLs, idempotency receipts, and error details.
- [ ] The accessible React wishlist/editor persists changes and shows validation
      and empty states.
- [ ] `dev`, `build`, `typecheck`, `test`, `test:e2e`, and `mcp` scripts work.

## Universal completion gate

- [ ] Targeted tests pass.
- [ ] `./scripts/check-all.sh` passes without weakening a gate.
- [ ] Build and Playwright E2E pass.
- [ ] MCP discovery and calls pass through the official SDK transport.
- [ ] Final diff review has no unresolved findings.
- [ ] GitHub CI and exact-head review are green before merge.
