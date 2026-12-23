import path from "node:path";
import { fileURLToPath } from "node:url";

export type AuthMode = "local" | "remote" | "hybrid";

export interface ServerConfig {
  host: string;
  apiPort: number;
  collabPort: number;
  dataDir: string;
  dbPath: string;
  metaDbPath: string;
  maxAttachmentBytes: number;
  maxReleaseBytes: number;
  heartbeatTimeoutMs: number;
  authMode: AuthMode;
  authVerifyUrl: string | null;
  authSecret: string;
  authBaseUrl: string;
  trustedOrigins: string[];
  serverName: string;
  publicApiUrl: string | null;
  publicCollabUrl: string | null;
  publicApiPort: number;
  publicCollabPort: number;
  authRateLimitEnabled?: boolean;
}

const DEFAULT_CLIENT_ORIGINS = [
  "http://localhost:1420",
  "http://127.0.0.1:1420",
  "tauri://localhost",
  "http://tauri.localhost",
  "https://tauri.localhost",
];

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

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

function parseAuthMode(value: string | undefined): AuthMode {
  if (value === "remote") return "remote";
  if (value === "hybrid") return "hybrid";
  return "local";
}

function normalizeOptionalUrl(value: string | undefined): string | null {
  const normalized = (value ?? "").trim().replace(/\/+$/, "");
  if (!normalized) return null;
  try {
    const url = new URL(normalized);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin + (url.pathname === "/" ? "" : url.pathname.replace(/\/+$/, ""));
  } catch {
    return null;
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const dataDir = env.DATA_DIR ? path.resolve(env.DATA_DIR) : path.join(REPO_ROOT, "data");
  const apiPort = intFromEnv(env.API_PORT, 3000);
  const host = env.HOST || "127.0.0.1";
  const authMode = parseAuthMode(env.AUTH_MODE);
  const authBaseUrl = (env.AUTH_BASE_URL || `http://localhost:${apiPort}`).replace(/\/+$/, "");
  const collabPort = intFromEnv(env.COLLAB_PORT, 3100);
  return {
    host,
    apiPort,
    dataDir,
    dbPath: path.resolve(env.AUTH_DB_PATH || path.join(dataDir, "auth.sqlite")),
    metaDbPath: path.resolve(env.META_DB_PATH || path.join(dataDir, "server.sqlite")),
    collabPort,
    maxAttachmentBytes: intFromEnv(env.MAX_ATTACHMENT_BYTES, 50 * 1024 * 1024),
    maxReleaseBytes: intFromEnv(env.MAX_RELEASE_BYTES, 512 * 1024 * 1024),
    heartbeatTimeoutMs: intFromEnv(env.HEARTBEAT_TIMEOUT_MS, 60_000),
    authMode,
    authVerifyUrl: env.AUTH_VERIFY_URL ? env.AUTH_VERIFY_URL.replace(/\/+$/, "") : null,
    authSecret: env.AUTH_SECRET || "project-graph-myserver-dev-secret-change-me",
    authBaseUrl,
    trustedOrigins: parseTrustedOrigins(env.AUTH_TRUSTED_ORIGINS, authBaseUrl),
    serverName: (env.SERVER_NAME || "Project Graph 协作服务器").trim() || "Project Graph 协作服务器",
    publicApiUrl: normalizeOptionalUrl(env.PUBLIC_API_URL),
    publicCollabUrl: normalizeOptionalUrl(env.PUBLIC_COLLAB_URL),
    publicApiPort: intFromEnv(env.PUBLIC_API_PORT, apiPort),
    publicCollabPort: intFromEnv(env.PUBLIC_COLLAB_PORT, collabPort),
    authRateLimitEnabled:
      env.AUTH_RATE_LIMIT === undefined
        ? process.env.NODE_ENV === "production"
        : env.AUTH_RATE_LIMIT !== "false" && env.AUTH_RATE_LIMIT !== "0",
  };
}
