import path from "node:path";

export type AuthMode = "local" | "remote";

export interface ServerConfig {
  host: string;
  apiPort: number;
  collabPort: number;
  dataDir: string;
  dbPath: string;
  maxAttachmentBytes: number;
  heartbeatTimeoutMs: number;
  authMode: AuthMode;
  authVerifyUrl: string | null;
  authSecret: string;
  authBaseUrl: string;
  trustedOrigins: string[];
}

const DEFAULT_CLIENT_ORIGINS = [
  "http://localhost:1420",
  "http://127.0.0.1:1420",
  "tauri://localhost",
  "http://tauri.localhost",
  "https://tauri.localhost",
];

function parseTrustedOrigins(raw: string | undefined, authBaseUrl: string): string[] {
  const origins = new Set<string>([authBaseUrl, ...DEFAULT_CLIENT_ORIGINS]);
  for (const item of (raw ?? "").split(",")) {
    const origin = item.trim().replace(/\/+$/, "");
    if (origin) origins.add(origin);
  }
  return [...origins];
}

function intFromEnv(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const dataDir = path.resolve(env.DATA_DIR || "data");
  const apiPort = intFromEnv(env.API_PORT, 3000);
  const host = env.HOST || "127.0.0.1";
  const authMode: AuthMode = env.AUTH_MODE === "remote" ? "remote" : "local";
  const authBaseUrl = (env.AUTH_BASE_URL || `http://localhost:${apiPort}`).replace(/\/+$/, "");
  return {
    host,
    apiPort,
    dataDir,
    dbPath: path.resolve(env.AUTH_DB_PATH || path.join(dataDir, "auth.sqlite")),
    collabPort: intFromEnv(env.COLLAB_PORT, 3100),
    maxAttachmentBytes: intFromEnv(env.MAX_ATTACHMENT_BYTES, 50 * 1024 * 1024),
    heartbeatTimeoutMs: intFromEnv(env.HEARTBEAT_TIMEOUT_MS, 60_000),
    authMode,
    authVerifyUrl: env.AUTH_VERIFY_URL ? env.AUTH_VERIFY_URL.replace(/\/+$/, "") : null,
    authSecret: env.AUTH_SECRET || "project-graph-myserver-dev-secret-change-me",
    authBaseUrl,
    trustedOrigins: parseTrustedOrigins(env.AUTH_TRUSTED_ORIGINS, authBaseUrl),
  };
}
