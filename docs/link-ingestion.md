# Secure link ingestion

The browser, `POST /api/links`, and MCP `shopping_save_link` tool call the same
`ItemService.saveLink` workflow. Inputs are normalized before duplicate lookup:
HTTP(S) scheme and host casing, default ports, fragments, and known tracking
parameters do not create distinct items. Unknown parameters remain part of the
identity, so meaningful variants stay separate.

The production retriever treats every page as untrusted data. It validates all
DNS answers, pins the validated address for the connection, and repeats the
validation for each redirect. Loopback, private, link-local, mapped-private,
reserved, multicast, and non-global IPv6 destinations are rejected. Retrieval
allows at most three redirects, 2 MiB of identity-encoded response data, and ten
seconds across DNS and HTTP work.

Retrieval never controls application behavior: bounded HTML title, description,
and image metadata are parsed only as strings. Tests use the deterministic
fixture adapter and controlled local HTTP fixtures, never live merchant pages.

Every imported item stores an immutable `linkProvenance` record containing the
normalized URL, final URL when retrieval succeeded, timestamp, retrieval status,
safe failure code, and source of each imported field. A blocked or failed page
still creates a useful item whose title is the hostname and whose unavailable
description and image are `null`. Re-saving the same normalized URL returns the
existing item without fetching again, preserving all user edits.

This boundary establishes network safety and factual provenance only. It does
not claim permission to access a page, compliance with a merchant's terms, live
availability, price accuracy, or purchase capability.
