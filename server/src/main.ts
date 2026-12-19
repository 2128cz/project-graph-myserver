import { startServer } from "./app";
import { loadConfig } from "./config";

async function main(): Promise<void> {
  const config = loadConfig();
  const server = await startServer(config);
  console.log(`[server] API listening on ${server.apiUrl}`);
  console.log(`[server] Collab HTTP/WS listening on ${server.collabUrl}`);
  console.log(`[server] Auth mode: ${config.authMode}, data dir: ${config.dataDir}`);

  const shutdown = async (signal: string) => {
    console.log(`[server] ${signal} received, shutting down...`);
    try {
      await server.close();
      process.exit(0);
    } catch (error) {
      console.error("[server] shutdown failed", error);
      process.exit(1);
    }
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error) => {
  console.error("[server] failed to start", error);
  process.exit(1);
});
