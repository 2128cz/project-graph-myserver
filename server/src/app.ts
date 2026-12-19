import type { AddressInfo } from "node:net";
import Fastify, { type FastifyInstance } from "fastify";
import { registerAdminAndPublicRoutes } from "./admin/routes";
import { AttachmentStore } from "./attachments/AttachmentStore";
import { createAuth, type AuthInstance } from "./auth/betterAuth";
import { BackupStore } from "./backups/BackupStore";
import { registerAuthRoutes } from "./auth/routes";
import { createAuthVerifier, withUserStore, withVerifierCache, type AuthVerifier } from "./auth/session";
import { registerCloudRoutes } from "./cloud";
import { buildCollabApp } from "./collab/httpApp";
import { attachCollabWs } from "./collab/wsServer";
import type { ServerConfig } from "./config";
import { attachRequestLogging, logger } from "./logger";
import { PresenceRegistry } from "./presence/PresenceRegistry";
import { ReleaseStore } from "./releases/ReleaseStore";
import { RoomError } from "./rooms/RoomManager";
import { RoomManager } from "./rooms/RoomManager";
import { StatsCollector } from "./stats/StatsCollector";
import { UserStore } from "./users/UserStore";

export interface RunningServer {
  config: ServerConfig;
  apiUrl: string;
  collabUrl: string;
  roomManager: RoomManager;
  attachmentStore: AttachmentStore;
  backupStore: BackupStore;
  registry: PresenceRegistry;
  verifier: AuthVerifier;
  userStore: UserStore;
  releaseStore: ReleaseStore;
  stats: StatsCollector;
  close(): Promise<void>;
}

function apiBaseUrl(config: ServerConfig, port: number): string {
  const host = config.host === "0.0.0.0" || config.host === "::" ? "localhost" : config.host;
  return `http://${host}:${port}`;
}

export async function startServer(config: ServerConfig): Promise<RunningServer> {
  const roomManager = new RoomManager(config.dataDir);
  const attachmentStore = new AttachmentStore(config.dataDir);
  const registry = new PresenceRegistry();
  const stats = new StatsCollector();
  const releaseStore = new ReleaseStore(config.dataDir);
  const backupStore = new BackupStore(config.dataDir);

  let auth: AuthInstance | undefined;
  let authDb: ReturnType<typeof createAuth>["db"] | undefined;
  if (config.authMode !== "remote") {
    const created = createAuth(config);
    auth = created.auth;
    authDb = created.db;
  }
  const userStore = new UserStore(config.metaDbPath, authDb);

  const baseVerifier = withUserStore(createAuthVerifier(config, auth), userStore);
  const verifier = withVerifierCache(baseVerifier);

  const apiApp = Fastify({ logger: false, bodyLimit: config.maxReleaseBytes + 1024 * 1024 });
  attachRequestLogging(apiApp);
  apiApp.addContentTypeParser("application/octet-stream", { parseAs: "buffer" }, (_request, body, done) => {
    done(null, body);
  });
  apiApp.setErrorHandler((error, request, reply) => {
    if (error instanceof RoomError) {
      return reply.status(error.status).send({ error: error.message });
    }
    const statusCode = (error as { statusCode?: number }).statusCode;
    if (statusCode === 413) {
      return reply.status(413).send({ error: "文件过大" });
    }
    if (statusCode && statusCode >= 400 && statusCode < 500) {
      return reply.status(statusCode).send({ error: (error as Error).message || "请求错误" });
    }
    logger.error("http", "API 请求处理失败", error, { method: request.method, path: request.url.split("?")[0] });
    return reply.status(500).send({ error: "服务器内部错误" });
  });
  apiApp.get("/health", async () => ({ ok: true }));
  if (auth) {
    registerAuthRoutes(apiApp, config, auth, userStore);
  }
  registerCloudRoutes(apiApp);
  registerAdminAndPublicRoutes(apiApp, {
    config,
    verifier,
    roomManager,
    attachmentStore,
    backupStore,
    registry,
    userStore,
    releaseStore,
    stats,
  });

  const collabApp = buildCollabApp({
    config,
    verifier,
    roomManager,
    attachmentStore,
    registry,
    userStore,
    stats,
  });

  await apiApp.listen({ port: config.apiPort, host: config.host });
  await collabApp.listen({ port: config.collabPort, host: config.host });

  const apiPort = (apiApp.server.address() as AddressInfo).port;
  const collabPort = (collabApp.server.address() as AddressInfo).port;
  const closeWs = attachCollabWs(collabApp.server, { config, verifier, roomManager, registry, stats });

  let closed = false;
  return {
    config,
    apiUrl: apiBaseUrl(config, apiPort),
    collabUrl: apiBaseUrl(config, collabPort),
    roomManager,
    attachmentStore,
    backupStore,
    registry,
    verifier,
    userStore,
    releaseStore,
    stats,
    async close() {
      if (closed) return;
      closed = true;
      closeWs();
      await apiApp.close();
      await collabApp.close();
      userStore.close();
      authDb?.close();
    },
  };
}
