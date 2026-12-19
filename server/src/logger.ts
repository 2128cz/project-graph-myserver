import type { FastifyInstance } from "fastify";

type LogLevel = "INFO" | "WARN" | "ERROR";
type LogFields = Record<string, unknown>;

const SILENT = process.env.NODE_ENV === "test" || process.env.LOG_SILENT === "1";
const SENSITIVE_KEY =
  /^(password|newPassword|currentPassword|temporaryPassword|token|secret|authSecret|authorization|cookie|inviteCode)$/i;

export function maskEmail(email: string): string {
  const at = email.indexOf("@");
  if (at <= 0) return "***";
  return `${email.slice(0, 1)}***${email.slice(at)}`;
}

function sanitizeText(value: string): string {
  return value.replace(/[\r\n]+/g, " ").slice(0, 200);
}

function formatValue(key: string, value: unknown): string | null {
  if (value === undefined) return null;
  if (SENSITIVE_KEY.test(key)) return `${key}=***`;
  if (value === null) return `${key}=null`;
  if (typeof value === "string") {
    const masked = /email/i.test(key) ? maskEmail(value) : value;
    return `${key}="${sanitizeText(masked)}"`;
  }
  if (typeof value === "number" || typeof value === "boolean") return `${key}=${value}`;
  return `${key}="${sanitizeText(String(value))}"`;
}

function write(level: LogLevel, scope: string, message: string, fields?: LogFields): void {
  if (SILENT) return;
  const parts = [`[${new Date().toISOString()}] [${level}] [${scope}] ${sanitizeText(message)}`];
  if (fields) {
    for (const [key, value] of Object.entries(fields)) {
      const formatted = formatValue(key, value);
      if (formatted) parts.push(formatted);
    }
  }
  const line = parts.join(" ");
  if (level === "ERROR") console.error(line);
  else if (level === "WARN") console.warn(line);
  else console.log(line);
}

export const logger = {
  info(scope: string, message: string, fields?: LogFields) {
    write("INFO", scope, message, fields);
  },
  warn(scope: string, message: string, fields?: LogFields) {
    write("WARN", scope, message, fields);
  },
  error(scope: string, message: string, error?: unknown, fields?: LogFields) {
    const errorMessage = error instanceof Error ? error.message : error === undefined ? undefined : String(error);
    write("ERROR", scope, message, { ...fields, ...(errorMessage ? { error: errorMessage } : {}) });
  },
};

export function attachRequestLogging(app: FastifyInstance): void {
  app.addHook("onResponse", async (request, reply) => {
    const path = request.url.split("?")[0];
    if (path === "/health" || path.startsWith("/api/collab/upload-progress/")) return;
    logger.info("http", `${request.method} ${path}`, {
      status: reply.statusCode,
      ms: Math.round(reply.elapsedTime),
    });
  });
}
