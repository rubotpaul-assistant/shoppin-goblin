import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";

import { ItemService } from "../../application/item-service";
import { defaultDatabasePath } from "../../infrastructure/application-data";
import { openDatabase } from "../../infrastructure/database";
import { SecureLinkMetadataRetriever } from "../../infrastructure/secure-link-metadata-retriever";
import { SqliteItemRepository } from "../../infrastructure/sqlite-item-repository";
import { buildMcpServer } from "./server";

export { defaultDatabasePath } from "../../infrastructure/application-data";

export async function runMcpServer(
  environment: NodeJS.ProcessEnv = process.env,
  transport: Transport = new StdioServerTransport(),
): Promise<ReturnType<typeof buildMcpServer>> {
  const database = openDatabase(defaultDatabasePath(environment));
  const server = buildMcpServer({
    service: new ItemService(new SqliteItemRepository(database), {
      linkMetadataRetriever: new SecureLinkMetadataRetriever(),
    }),
  });
  server.server.onclose = () => database.close();
  await server.connect(transport);
  return server;
}

if (require.main === module) {
  runMcpServer().catch((error: unknown) => {
    console.error("Shoppin Goblin MCP server failed", error);
    process.exitCode = 1;
  });
}
