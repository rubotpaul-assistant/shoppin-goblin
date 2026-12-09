import { homedir } from "node:os";
import { join } from "node:path";

export function defaultDatabasePath(
  environment: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  if (environment.SHOPPIN_GOBLIN_DATABASE_PATH !== undefined) {
    return environment.SHOPPIN_GOBLIN_DATABASE_PATH;
  }
  if (platform === "win32") {
    return join(
      environment.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"),
      "ShoppinGoblin",
      "shopping.sqlite",
    );
  }
  if (platform === "darwin") {
    return join(
      homedir(),
      "Library",
      "Application Support",
      "ShoppinGoblin",
      "shopping.sqlite",
    );
  }
  return join(
    environment.XDG_DATA_HOME ?? join(homedir(), ".local", "share"),
    "shoppin-goblin",
    "shopping.sqlite",
  );
}
