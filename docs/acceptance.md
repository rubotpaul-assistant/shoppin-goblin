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

## Issue #4 requirements

- [ ] Canonical URL normalization deduplicates tracking-only differences while
      preserving meaningful query variants.
- [ ] Every DNS answer and redirect destination is validated; connections pin a
      validated public address.
- [ ] Retrieval is limited to three redirects, 2 MiB, and ten seconds.
- [ ] Successful and failed imports persist honest field-level provenance.
- [ ] Failed retrieval saves a hostname fallback with null unavailable facts.
- [ ] Duplicate imports reuse the item without refetching or overwriting edits.
- [ ] Browser, HTTP, and MCP expose the shared save-link workflow.
- [ ] Tests use deterministic or controlled fixtures rather than live merchants.
