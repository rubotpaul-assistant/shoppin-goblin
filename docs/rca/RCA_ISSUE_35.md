# RCA, issue #35: the dashboard card can't load

## Problem statement

The Shoppin' dashboard card never draws in a chat. The tool `shoppin_show_dashboard` answers with its data, but reading the page that draws it fails:

```
resources/read ui://shoppin-goblin/dashboard.html
EACCES: permission denied, open '/app/dashboard/goblin-dashboard.html'
```

Reproduced on the live service twice on Dec 27, 2026, and in a local image with the same `COPY` line, run as an unprivileged user:

```
dr--r--r-- /app/dashboard
wc: /app/dashboard/goblin-dashboard.html: Permission denied
```

## Root cause

`Dockerfile`: `COPY --chmod=0444 dashboard/goblin-dashboard.html ./dashboard/`

`/app/dashboard` doesn't exist yet, so the build creates it, and gives the new folder the same `0444` as the file. A folder without its execute bit can't be entered. The service runs as `node`, not root, so it can't open the page inside.

## Analysis

`--chmod=0444` works for `gateway.py` and `package.json`, because `/app` already exists there. The dashboard line reads the same but also creates a folder. The goblins that copy the whole folder, or ship the page inside a Python package, get a normal folder and serve the page.

## Impact

- **Severity:** high. The card has never been able to load on Railway since it shipped on Dec 23.
- **Scope:** every chat, every account. The dashboard on the site is a different page and still works.

## Contributing factors

- The tests read the page from the checkout, where permissions are normal. Nothing builds or runs the image.
- The health check doesn't touch the page.
- The deploy check looked at tools and health, not at `resources/read`.

## Fix strategy

1. **Copy without `--chmod` (recommended).** The file is already world readable in Git, and the folder gets the normal `0755`.
2. Create the folder first in its own `RUN`. Works, but adds a layer to keep a mode nobody needs.
3. Start as root. No.

## Prevention

- A test that fails when a `COPY --chmod` without an execute bit creates a folder.
- After each redeploy, read the page through the connector, not only the health check.
