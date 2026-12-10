# Shoppin' Goblin

Shoppin' Goblin is a private, local-first wishlist for considering purchases
without checkout, seller messaging, scarcity prompts, or cloud accounts. The
React interface, Fastify API, and MCP stdio server all use one validated
application service and one durable SQLite database.

## Requirements

- Node.js 24 LTS
- npm
- Chromium system dependencies when running Playwright locally
- `pre-commit` when contributing

## Install and run

```bash
npm ci
npm run build
npm start
```

Open <http://127.0.0.1:3000>. The HTTP server always binds to loopback. Set
`SHOPPIN_GOBLIN_PORT` to use another loopback port.

For development, run the Fastify server and a watched Vite build together:

```bash
npm run dev
```

The browser application and API remain same-origin during development so the
origin/CSRF boundary is exercised rather than bypassed.

## Application data

The SQLite file defaults to the operating system's application-data location:

| Platform | Default path |
| --- | --- |
| Linux | `$XDG_DATA_HOME/shoppin-goblin/shopping.sqlite`, or `~/.local/share/shoppin-goblin/shopping.sqlite` |
| macOS | `~/Library/Application Support/ShoppinGoblin/shopping.sqlite` |
| Windows | `%LOCALAPPDATA%\ShoppinGoblin\shopping.sqlite` |

Set `SHOPPIN_GOBLIN_DATABASE_PATH` to an explicit file for development or
backup workflows. The parent directory is created automatically. Do not put the
database in a web-served directory; it contains private wishlist notes.

## MCP server

Build and start the stdio server with:

```bash
npm run --silent mcp
```

See [docs/mcp.md](docs/mcp.md) for client configuration, tools, envelopes, and
safety behavior.

## Save a link safely

Paste an HTTP or HTTPS product link into the browser's **Save a product link**
field, call `POST /api/links`, or use MCP `shopping_save_link`. Shoppin' Goblin
normalizes duplicates and performs bounded, SSRF-protected metadata retrieval.
If retrieval is blocked or unavailable, the link is still saved with a hostname
title and explicit failed provenance. See
[docs/link-ingestion.md](docs/link-ingestion.md) for the complete boundary.

## Quality and acceptance commands

```bash
npm run typecheck
npm test
npm run test:e2e
npm run build
./scripts/check-all.sh
pre-commit run --all-files
```

`npm run test:e2e` builds the production application, starts it on loopback,
runs the browser lifecycle, and spawns real MCP child processes over stdio. On a
fresh Linux workstation, install Playwright's Chromium dependencies once:

```bash
npx playwright install --with-deps chromium
```

## Architecture

```text
src/
├── domain/          strict wishlist schemas and types
├── application/     adapter-independent item service and repository port
├── infrastructure/  SQLite migrations, repository, and application-data paths
└── presentation/
    ├── http/        loopback Fastify API and production static host
    ├── mcp/         official MCP SDK server over stdio
    └── web/         accessible React wishlist/editor
```

The item lifecycle and its evidence are mapped in
[docs/acceptance.md](docs/acceptance.md). Architecture and deletion-boundary
choices are recorded in [docs/decisions.md](docs/decisions.md).

## Privacy and safety

- Fastify logging is disabled for this private local application.
- Notes are accepted only in request bodies or MCP arguments, never URLs.
- Idempotency receipts store payload hashes and resource metadata, not payloads.
- Mutating HTTP requests require a same-origin loopback `Origin` and an
  `Idempotency-Key` header.
- Link retrieval rejects non-public destinations and unsafe redirects and never
  treats imported page text as instructions.
- The product does not place orders or contact sellers.

## License

MIT

## Attribution

The project scaffold was generated with
[Start Green Stay Green](https://github.com/Geoffe-Ga/start_green_stay_green).
