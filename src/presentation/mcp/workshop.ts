import { isAbsolute, join } from "node:path";
import { runMcpServer } from "./main";

const directory = process.env.WORKSHOP_DATA_DIR;
if (!directory || !isAbsolute(directory)) {
  throw new Error("Expected an absolute WORKSHOP_DATA_DIR from the gateway");
}

void runMcpServer({
  SHOPPIN_GOBLIN_DATABASE_PATH: join(directory, "shopping.sqlite"),
}).catch(() => {
  console.error("Could not start the Workshop MCP service");
  process.exitCode = 1;
});
