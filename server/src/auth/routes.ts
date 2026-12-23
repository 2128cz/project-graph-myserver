import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { fromNodeHeaders } from "better-auth/node";
import type { ServerConfig } from "../config";
import { logger } from "../logger";
import type { UserStore } from "../users/UserStore";
import type { AuthInstance } from "./betterAuth";

function trustedClientRateLimitKey(request: FastifyRequest): string {
  const remote = request.ip || request.socket.remoteAddress || "unknown";
  const rawDeviceId = request.headers["x-device-id"];
  const deviceId = (Array.isArray(rawDeviceId) ? rawDeviceId[0] : rawDeviceId)?.trim();
  if (deviceId && /^[A-Za-z0-9._:-]{8,128}$/.test(deviceId)) {
    const digest = crypto.createHash("sha256").update(`${remote}|${deviceId}`).digest();
    return `10.${digest[0]}.${digest[1]}.${digest[2]}`;
  }
  return remote;
}

function extractRequestEmail(body: string | undefined): string | undefined {
  if (!body) return undefined;
  try {
    const parsed = JSON.parse(body) as { email?: unknown };
    return typeof parsed.email === "string" ? parsed.email : undefined;
  } catch {
    return undefined;
  }
}

export function registerAuthRoutes(
  app: FastifyInstance,
  _config: ServerConfig,
  auth: AuthInstance,
  userStore?: UserStore,
): void {
  app.route({
    method: ["GET", "POST"],
    url: "/api/auth/*",
    async handler(request, reply) {
      const url = new URL(request.url, "http://" + (request.headers.host ?? "localhost"));
      const headers = new Headers(fromNodeHeaders(request.headers));
      headers.delete("content-length");
      headers.set("x-client-ip", trustedClientRateLimitKey(request));
      let body: string | undefined;
      if (request.method !== "GET" && request.body !== undefined) {
        body = typeof request.body === "string" ? request.body : JSON.stringify(request.body);
      }
      const authRequest = new Request(url.toString(), {
        method: request.method,
        headers,
        ...(body !== undefined ? { body } : {}),
      });
      const response = await auth.handler(authRequest);
      reply.status(response.status);
      response.headers.forEach((value, key) => {
        if (key.toLowerCase() === "set-cookie") return;
        reply.header(key, value);
      });
      const cookies = response.headers.getSetCookie?.() ?? [];
      if (cookies.length > 0) {
        reply.header("set-cookie", cookies);
      }
      const text = await response.text();
      const authAction =
        request.method === "POST"
          ? url.pathname === "/api/auth/sign-up/email"
            ? "注册"
            : url.pathname === "/api/auth/sign-in/email"
              ? "登录"
              : undefined
          : undefined;
      let parsedUser: { id?: string; email?: string; name?: string } | undefined;
      let parsedError: { code?: string; message?: string } | undefined;
      if (text) {
        try {
          const parsed = JSON.parse(text) as {
            user?: { id?: string; email?: string; name?: string };
            code?: string;
            message?: string;
          };
          parsedUser = parsed.user;
          if (!response.ok) parsedError = { code: parsed.code, message: parsed.message };
        } catch {
          // 响应不是 JSON 时跳过用户信息解析
        }
      }
      if (authAction) {
        if (response.ok) {
          logger.info("auth", `${authAction}成功`, { userId: parsedUser?.id, email: parsedUser?.email });
        } else {
          logger.warn("auth", `${authAction}失败`, {
            status: response.status,
            email: extractRequestEmail(body),
            code: parsedError?.code,
            message: parsedError?.message,
          });
        }
      }
      if (
        response.ok &&
        request.method === "POST" &&
        url.pathname === "/api/auth/sign-up/email" &&
        userStore &&
        parsedUser?.id &&
        parsedUser.email
      ) {
        userStore.registerLocalUser({
          id: parsedUser.id,
          email: parsedUser.email,
          name: parsedUser.name ?? "",
        });
      }
      return reply.send(text || null);
    },
  });

}
