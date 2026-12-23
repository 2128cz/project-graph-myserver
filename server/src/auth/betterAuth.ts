import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { betterAuth } from "better-auth";
import { bearer } from "better-auth/plugins";
import type { ServerConfig } from "../config";
import { ensureDir } from "../storage/jsonStore";
import { ensureAuthSchema } from "./schema";

export type AuthInstance = ReturnType<typeof createAuth>["auth"];

export function createAuth(config: ServerConfig) {
  ensureDir(path.dirname(config.dbPath));
  const db = new DatabaseSync(config.dbPath);
  ensureAuthSchema(db);
  const auth = betterAuth({
    database: db,
    secret: config.authSecret,
    baseURL: config.authBaseUrl,
    trustedOrigins: config.trustedOrigins,
    emailAndPassword: { enabled: true },
    advanced: {
      ipAddress: {
        ipAddressHeaders: ["x-client-ip"],
      },
    },
    rateLimit: {
      enabled: config.authRateLimitEnabled ?? process.env.NODE_ENV === "production",
    },
    plugins: [bearer()],
  });
  return { auth, db };
}
