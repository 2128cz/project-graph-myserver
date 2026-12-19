import type { FastifyInstance } from "fastify";

export function registerCloudRoutes(app: FastifyInstance): void {
  app.get("/api/announcements", async () => []);

  app.post("/api/telemetry", async (_request, reply) => {
    return reply.status(200).send({ ok: true });
  });

  app.get("/api/donations", async () => []);

  app.get("/ext/marketplace", async (_request, reply) => {
    reply.type("text/html; charset=utf-8");
    return MARKETPLACE_HTML;
  });
}

const MARKETPLACE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Project Graph 扩展市场</title>
</head>
<body>
  <h1>扩展市场</h1>
  <p>当前自建服务未启用扩展市场。</p>
</body>
</html>`;
