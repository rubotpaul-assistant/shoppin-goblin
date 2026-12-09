import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { readPort, runHttpServer } from "../../../src/presentation/http/main";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("HTTP runtime", () => {
  it("uses the default or configured valid port", () => {
    expect(readPort({})).toBe(3000);
    expect(readPort({ SHOPPIN_GOBLIN_PORT: "4173" })).toBe(4173);
  });

  it.each(["0", "65536", "1.5", "port", " 3000"])(
    "rejects invalid port %j",
    (value) => {
      expect(() => readPort({ SHOPPIN_GOBLIN_PORT: value })).toThrow(
        /integer from 1 through 65535/u,
      );
    },
  );

  it("starts on loopback, serves the UI, and closes its database", async () => {
    const directory = temporaryDirectory("shoppin-http-");
    const webRoot = join(directory, "web");
    const databasePath = join(directory, "shopping.sqlite");
    mkdirSync(webRoot);
    writeFileSync(join(webRoot, "index.html"), "<h1>Production UI</h1>");
    const port = await availablePort();

    const app = await runHttpServer({
      SHOPPIN_GOBLIN_DATABASE_PATH: databasePath,
      SHOPPIN_GOBLIN_PORT: String(port),
      SHOPPIN_GOBLIN_WEB_ROOT: webRoot,
    });
    try {
      const response = await app.inject({ method: "GET", url: "/" });
      expect(response.body).toContain("Production UI");
      expect(app.server.address()).not.toBeNull();
    } finally {
      await app.close();
    }
  });
});

function temporaryDirectory(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  directories.push(directory);
  return directory;
}

function availablePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        server.close();
        reject(new Error("Could not allocate a loopback test port"));
        return;
      }
      server.close((error) => {
        if (error === undefined) {
          resolve(address.port);
        } else {
          reject(error);
        }
      });
    });
  });
}
