import type { AddressInfo } from "node:net";
import Fastify, { type FastifyInstance } from "fastify";
import { createAuth, type AuthInstance } from "./auth/betterAuth";
import { registerAuthRoutes } from "./auth/routes";
import { createAuthVerifier, withVerifierCache, type AuthVerifier } from "./auth/session";
import { AttachmentStore } from "./attachments/AttachmentStore";
import { registerCloudRoutes } from "./cloud";
import { buildCollabApp } from "./collab/httpApp";
import { attachCollabWs } from "./collab/wsServer";
import type { ServerConfig } from "./config";
import { PresenceRegistry } from "./presence/PresenceRegistry";
import { RoomManager } from "./rooms/RoomManager";

export interface RunningServer {
  config: ServerConfig;
  apiUrl: string;
  collabUrl: string;
  roomManager: RoomManager;
  attachmentStore: AttachmentStore;
  registry: PresenceRegistry;
  verifier: AuthVerifier;
  close(): Promise<void>;
}

function apiBaseUrl(config: ServerConfig, port: number): string {
  const host = config.host === "0.0.0.0" || config.host === "::" ? "localhost" : config.host;
  return `http://${host}:${port}`;
}

function buildApiApp(config: ServerConfig, auth: AuthInstance | undefined): FastifyInstance {
  const app = Fastify({ logger: false });
  app.setErrorHandler((error, request, reply) => {
    request.log.error(error);
    const statusCode = (error as { statusCode?: number }).statusCode;
    if (statusCode && statusCode >= 400 && statusCode < 500) {
      return reply.status(statusCode).send({ error: (error as Error).message || "请求错误" });
    }
    return reply.status(500).send({ error: "服务器内部错误" });
  });
  app.get("/health", async () => ({ ok: true }));
  if (auth) {
    registerAuthRoutes(app, config, auth);
  }
  registerCloudRoutes(app);
  return app;
}

export async function startServer(config: ServerConfig): Promise<RunningServer> {
  const roomManager = new RoomManager(config.dataDir);
  const attachmentStore = new AttachmentStore(config.dataDir);
  const registry = new PresenceRegistry();

  let auth: AuthInstance | undefined;
  let db: ReturnType<typeof createAuth>["db"] | undefined;
  if (config.authMode === "local") {
    const created = createAuth(config);
    auth = created.auth;
    db = created.db;
  }
  const verifier = withVerifierCache(createAuthVerifier(config, auth));

  const apiApp = buildApiApp(config, auth);
  const collabApp = buildCollabApp({
    config,
    verifier,
    roomManager,
    attachmentStore,
    registry,
  });

  await apiApp.listen({ port: config.apiPort, host: config.host });
  await collabApp.listen({ port: config.collabPort, host: config.host });

  const apiPort = (apiApp.server.address() as AddressInfo).port;
  const collabPort = (collabApp.server.address() as AddressInfo).port;
  const closeWs = attachCollabWs(collabApp.server, { config, verifier, roomManager, registry });

  let closed = false;
  return {
    config,
    apiUrl: apiBaseUrl(config, apiPort),
    collabUrl: apiBaseUrl(config, collabPort),
    roomManager,
    attachmentStore,
    registry,
    verifier,
    async close() {
      if (closed) return;
      closed = true;
      closeWs();
      await apiApp.close();
      await collabApp.close();
      db?.close();
    },
  };
}
