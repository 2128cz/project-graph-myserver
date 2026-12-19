import type { FastifyInstance } from "fastify";
import { fromNodeHeaders } from "better-auth/node";
import type { ServerConfig } from "../config";
import { logger } from "../logger";
import type { UserStore } from "../users/UserStore";
import type { AuthInstance } from "./betterAuth";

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
      if (text) {
        try {
          parsedUser = (JSON.parse(text) as { user?: { id?: string; email?: string; name?: string } }).user;
        } catch {
          // 响应不是 JSON 时跳过用户信息解析
        }
      }
      if (authAction) {
        if (response.ok) {
          logger.info("auth", `${authAction}成功`, { userId: parsedUser?.id, email: parsedUser?.email });
        } else {
          logger.warn("auth", `${authAction}失败`, { status: response.status });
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

  app.get("/register", async (_request, reply) => {
    reply.type("text/html; charset=utf-8");
    return REGISTER_PAGE_HTML;
  });
}

export const REGISTER_PAGE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Project Graph 注册</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 420px; margin: 48px auto; padding: 0 16px; color: #111; }
  h1 { font-size: 20px; }
  label { display: block; margin: 12px 0 4px; font-size: 14px; }
  input { width: 100%; box-sizing: border-box; padding: 8px; font-size: 14px; }
  button { margin-top: 16px; width: 100%; padding: 10px; font-size: 14px; cursor: pointer; }
  #result { margin-top: 16px; font-size: 14px; white-space: pre-wrap; }
  a { color: #2563eb; }
</style>
</head>
<body>
  <h1>Project Graph 账号注册</h1>
  <p>第一个在本服务器注册的账号将自动成为管理员。注册完成后请回到 Project Graph 桌面端的「设置 → 账户」使用邮箱和密码登录。</p>
  <form id="form">
    <label for="name">昵称</label>
    <input id="name" name="name" required maxlength="64" />
    <label for="email">邮箱</label>
    <input id="email" name="email" type="email" required />
    <label for="password">密码（至少 8 位）</label>
    <input id="password" name="password" type="password" required minlength="8" maxlength="128" />
    <button type="submit">注册</button>
  </form>
  <div id="result" role="status"></div>
  <p><a href="/">返回首页</a> · <a href="/admin">管理后台</a></p>
  <script>
    (function () {
      var form = document.getElementById("form");
      var result = document.getElementById("result");
      form.addEventListener("submit", async function (event) {
        event.preventDefault();
        result.textContent = "提交中...";
        try {
          var response = await fetch("/api/auth/sign-up/email", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: document.getElementById("name").value.trim(),
              email: document.getElementById("email").value.trim(),
              password: document.getElementById("password").value
            })
          });
          var text = await response.text();
          if (response.ok) {
            result.textContent = "注册成功，请回到 Project Graph 桌面端登录，或前往 /admin 登录管理后台。";
            form.reset();
          } else {
            result.textContent = "注册失败：" + text;
          }
        } catch (error) {
          result.textContent = "注册失败：" + String(error);
        }
      });
    })();
  </script>
</body>
</html>`;
