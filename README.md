# Shoppin' Goblin

Give “maybe I should buy that” somewhere to go besides the checkout. Shoppin'
Goblin is a local-first wishlist where you can save an item, jot down why it
caught your eye, and come back to the decision with a cooler head.

## Try the wishlist

Use the [project’s Node.js runtime](Dockerfile) (Node.js 24) and npm. From the
repository root, run the following commands.

```sh
npm ci
npm run build
npm start
```

Open <http://127.0.0.1:3000>. Add something you're considering and leave a note
for your future self. Edit the entry as you learn more, or archive it when
you're done considering it. Buying anything is entirely up to you.

To try the hosted connector, sign in through the
[Workshop product page](https://geoffe-gallinger.com/workshop/shoppin-goblin/).
Workshop keeps a separate wishlist for your account. Ask to see your dashboard
for a card with how many things you're thinking over, waiting on or ready to
decide. The dashboard page can also open the past year of things you let go or put
away, by title. The local browser uses the database on your computer.

## Use it from an agent

The browser and Model Context Protocol (MCP) server use the same item service
and local SQLite store. Configure your client to launch
`npm run --silent mcp` from the repository root. The
[MCP guide](docs/mcp.md) covers client setup and tool arguments.

The local HTTP server listens on loopback. The database uses the
[application-data directory for your platform](src/infrastructure/application-data.ts).
To keep your notes in a particular
private directory, set `SHOPPIN_GOBLIN_DATABASE_PATH` to the database file you
want to use. See the [design decisions](docs/decisions.md) for storage and
deletion behavior.

## License and attribution

MIT. Project scaffold by [Start Green Stay Green](https://github.com/Geoffe-Ga/start_green_stay_green).
