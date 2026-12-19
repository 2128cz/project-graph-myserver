import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { z } from "zod";
import type { AttachmentStore } from "../attachments/AttachmentStore";
import type { AuthUser, AuthVerifier } from "../auth/session";
import type { ServerConfig } from "../config";
import type { PresenceRegistry } from "../presence/PresenceRegistry";
import type { RoomManager } from "../rooms/RoomManager";
import { RoomError } from "../rooms/RoomManager";

export interface CollabHttpDeps {
  config: ServerConfig;
  verifier: AuthVerifier;
  roomManager: RoomManager;
  attachmentStore: AttachmentStore;
  registry: PresenceRegistry;
}

const stageSchema = z.object({
  objects: z.record(z.string(), z.unknown()),
  order: z.array(z.string()),
});

const referencesSchema = z.object({
  sections: z.record(z.string(), z.array(z.string())),
  files: z.array(z.string()),
});

const createRoomSchema = z.object({
  stage: stageSchema,
  tags: z.array(z.string()),
  references: referencesSchema,
});

const joinRoomSchema = z.object({
  inviteCode: z.string().min(1).max(64),
});

function parseBody<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new RoomError(400, "请求格式不正确");
  return result.data;
}

export function getBearerToken(request: FastifyRequest): string {
  const header = request.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) return "";
  return header.slice("Bearer ".length).trim();
}

export async function requireUser(request: FastifyRequest, verifier: AuthVerifier): Promise<AuthUser> {
  const user = await verifier.verify(getBearerToken(request));
  if (!user) throw new RoomError(401, "未登录或登录已过期");
  return user;
}

export function buildCollabApp(deps: CollabHttpDeps): FastifyInstance {
  const { config, verifier, roomManager, attachmentStore, registry } = deps;
  const app = Fastify({
    logger: false,
    bodyLimit: config.maxAttachmentBytes + 1024 * 1024,
  });

  app.addContentTypeParser("*", { parseAs: "buffer" }, (_request, body, done) => {
    done(null, body);
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof RoomError) {
      return reply.status(error.status).send({ error: error.message });
    }
    const statusCode = (error as { statusCode?: number }).statusCode;
    if (statusCode === 413) {
      return reply.status(413).send({ error: "附件过大" });
    }
    if (statusCode && statusCode >= 400 && statusCode < 500) {
      return reply.status(statusCode).send({ error: (error as Error).message || "请求错误" });
    }
    request.log.error(error);
    return reply.status(500).send({ error: "服务器内部错误" });
  });

  app.setNotFoundHandler((_request, reply) => {
    return reply.status(404).send({ error: "接口不存在" });
  });

  app.get("/health", async () => ({ ok: true }));

  app.post("/api/collab/rooms", async (request) => {
    const user = await requireUser(request, verifier);
    const input = parseBody(createRoomSchema, request.body);
    const room = roomManager.createRoom(user, input);
    return room.toHttpResponse();
  });

  app.post("/api/collab/rooms/join", async (request) => {
    const user = await requireUser(request, verifier);
    const input = parseBody(joinRoomSchema, request.body);
    const { room, member } = roomManager.joinByInvite(user, input.inviteCode);
    return { ...room.toHttpResponse(), you: { ...member } };
  });

  app.get<{ Params: { roomId: string } }>("/api/collab/rooms/:roomId/attachments", async (request) => {
    const user = await requireUser(request, verifier);
    const room = roomManager.getRoom(request.params.roomId);
    if (!room) throw new RoomError(404, "房间不存在");
    roomManager.requireMember(room, user.id);
    return { attachments: attachmentStore.list(room.roomId) };
  });

  app.put<{ Params: { roomId: string; attachmentId: string } }>(
    "/api/collab/rooms/:roomId/attachments/:attachmentId",
    async (request) => {
      const user = await requireUser(request, verifier);
      const room = roomManager.getRoom(request.params.roomId);
      if (!room) throw new RoomError(404, "房间不存在");
      const member = roomManager.requireMember(room, user.id);
      if (member.role === "viewer") throw new RoomError(403, "当前为只读权限，无法上传附件");

      const { attachmentId } = request.params;
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(attachmentId)) {
        throw new RoomError(400, "附件 ID 不合法");
      }
      const rawBody = request.body;
      let data: Buffer;
      if (Buffer.isBuffer(rawBody)) {
        data = rawBody;
      } else if (typeof rawBody === "string") {
        data = Buffer.from(rawBody);
      } else if (rawBody instanceof Uint8Array) {
        data = Buffer.from(rawBody);
      } else {
        throw new RoomError(400, "附件内容无效");
      }
      if (data.length > config.maxAttachmentBytes) {
        throw new RoomError(413, "附件过大");
      }
      const contentTypeHeader = request.headers["content-type"];
      const contentType =
        typeof contentTypeHeader === "string" && contentTypeHeader.trim()
          ? contentTypeHeader
          : "application/octet-stream";
      attachmentStore.save(room.roomId, attachmentId, data, contentType);
      registry.broadcast(room.roomId, { type: "attachment", attachmentId, contentType });
      return { ok: true };
    },
  );

  app.get<{ Params: { roomId: string; attachmentId: string } }>(
    "/api/collab/rooms/:roomId/attachments/:attachmentId",
    async (request, reply) => {
      const user = await requireUser(request, verifier);
      const room = roomManager.getRoom(request.params.roomId);
      if (!room) throw new RoomError(404, "房间不存在");
      roomManager.requireMember(room, user.id);
      const attachment = attachmentStore.read(room.roomId, request.params.attachmentId);
      if (!attachment) throw new RoomError(404, "附件不存在");
      reply.header("content-type", attachment.contentType);
      return reply.send(attachment.data);
    },
  );

  return app;
}
