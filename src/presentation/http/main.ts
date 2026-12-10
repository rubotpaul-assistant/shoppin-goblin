import { resolve } from "node:path";

import type { FastifyInstance } from "fastify";

import { ItemService } from "../../application/item-service";
import { defaultDatabasePath } from "../../infrastructure/application-data";
import { openDatabase } from "../../infrastructure/database";
import { SecureLinkMetadataRetriever } from "../../infrastructure/secure-link-metadata-retriever";
import { SqliteItemRepository } from "../../infrastructure/sqlite-item-repository";
import { buildHttpApp } from "./app";
import { listenOnLoopback } from "./server";

const DEFAULT_PORT = 3000;

export async function runHttpServer(
  environment: NodeJS.ProcessEnv = process.env,
): Promise<FastifyInstance> {
  const database = openDatabase(defaultDatabasePath(environment));
  const app = buildHttpApp({
    service: new ItemService(new SqliteItemRepository(database), {
      linkMetadataRetriever: new SecureLinkMetadataRetriever(),
    }),
    staticRoot:
      environment.SHOPPIN_GOBLIN_WEB_ROOT ?? resolve(process.cwd(), "dist/web"),
  });
  app.addHook("onClose", () => {
    database.close();
  });
  try {
    await listenOnLoopback(app, { port: readPort(environment) });
    return app;
  } catch (error) {
    await app.close();
    throw error;
  }
}

export function readPort(environment: NodeJS.ProcessEnv): number {
  const value = environment.SHOPPIN_GOBLIN_PORT;
  if (value === undefined) {
    return DEFAULT_PORT;
  }
  if (!/^\d+$/u.test(value)) {
    throw new Error(
      "SHOPPIN_GOBLIN_PORT must be an integer from 1 through 65535",
    );
  }
  const port = Number(value);
  if (port < 1 || port > 65_535) {
    throw new Error(
      "SHOPPIN_GOBLIN_PORT must be an integer from 1 through 65535",
    );
  }
  return port;
}

if (require.main === module) {
  runHttpServer().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error(`Shoppin Goblin HTTP server failed: ${message}`);
    process.exitCode = 1;
  });
}
