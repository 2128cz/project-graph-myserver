import crypto from "node:crypto";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { z } from "zod";
import type { AttachmentStore } from "../attachments/AttachmentStore";
import type { AuthUser, AuthVerifier } from "../auth/session";
import type { ServerConfig } from "../config";
import { attachRequestLogging, logger } from "../logger";
import type { PresenceRegistry } from "../presence/PresenceRegistry";
import type { OrphanRoomClaim, RoomManager } from "../rooms/RoomManager";
import { RoomError } from "../rooms/RoomManager";
import { UploadProgressRegistry } from "../rooms/UploadProgress";
import type { StatsCollector } from "../stats/StatsCollector";
import type { UserStore } from "../users/UserStore";

export interface CollabHttpDeps {
  config: ServerConfig;
  verifier: AuthVerifier;
  roomManager: RoomManager;
  attachmentStore: AttachmentStore;
  registry: PresenceRegistry;
  userStore: UserStore;
  stats?: StatsCollector;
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
  title: z.string().max(200).optional(),
  description: z.string().max(1000).optional(),
  roomCode: z.string().max(64).optional(),
  listed: z.boolean().optional(),
  inviteRequired: z.boolean().optional(),
  password: z.string().max(128).nullish(),
  defaultRole: z.enum(["editor", "viewer"]).optional(),
  editPolicy: z.enum(["open", "request", "invite"]).optional(),
});

const joinRoomSchema = z.object({
  roomId: z.string().max(128).optional(),
  roomCode: z.string().max(64).optional(),
  inviteCode: z.string().max(64).optional(),
  password: z.string().max(128).optional(),
});

const updateRoomSchema = z.object({
  title: z.string().max(200).optional(),
  description: z.string().max(1000).optional(),
  roomCode: z.string().max(64).optional(),
  listed: z.boolean().optional(),
  inviteRequired: z.boolean().optional(),
  defaultRole: z.enum(["editor", "viewer"]).optional(),
  editPolicy: z.enum(["open", "request", "invite"]).optional(),
  password: z.string().max(128).nullish(),
});

const editRequestSchema = z.object({ message: z.string().max(300).optional() });
const resolveEditRequestSchema = z.object({ approve: z.boolean() });
const memberRoleSchema = z.object({ role: z.enum(["editor", "viewer"]) });

const reconcileSchema = z.object({
  baseVersion: z.number().int().min(0),
  base: stageSchema,
  local: stageSchema,
  opId: z.string().max(200).optional(),
  sessionId: z.string().max(128).nullish(),
  baseTags: z.array(z.string()).optional(),
  localTags: z.array(z.string()).optional(),
  baseReferences: referencesSchema.optional(),
  localReferences: referencesSchema.optional(),
});

const resolveConflictsSchema = z.object({
  expectedVersion: z.number().int().min(0),
  opId: z.string().max(200).optional(),
  sessionId: z.string().max(128).nullish(),
  decisions: z
    .array(
      z.object({
        key: z.string().min(1).max(512),
        entityId: z.string().nullish(),
        path: z.string().max(512).optional(),
        choice: z.enum(["local", "server"]),
        value: z.unknown().optional(),
        delete: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(1000),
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

function getProgressId(request: FastifyRequest): string | null {
  const raw = request.headers["x-upload-progress-id"];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value || !/^[A-Za-z0-9_-]{1,64}$/.test(value)) return null;
  return value;
}

export function buildCollabApp(deps: CollabHttpDeps): FastifyInstance {
  const { config, verifier, roomManager, attachmentStore, registry, userStore, stats } = deps;
  const uploadProgress = new UploadProgressRegistry();
  const syncClaimedRooms = (claimed: OrphanRoomClaim[]): void => {
    for (const claim of claimed) {
      registry.syncMember(claim.room.roomId, claim.member);
      registry.broadcast(claim.room.roomId, { type: "room_update", room: claim.room.toSummary() });
    }
  };
  const app = Fastify({
    logger: false,
    bodyLimit: config.maxAttachmentBytes + 1024 * 1024,
  });
  attachRequestLogging(app);

  app.addHook("onRequest", async (request) => {
    const length = Number(request.headers["content-length"] ?? 0);
    if (Number.isFinite(length) && length > 0) stats?.recordBytesIn(length);
  });
  app.addHook("onResponse", async (_request, reply) => {
    const length = Number(reply.getHeader("content-length") ?? 0);
    if (Number.isFinite(length) && length > 0) stats?.recordBytesOut(length);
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
    logger.error("collab-http", "协作接口处理失败", error, {
      method: request.method,
      path: request.url.split("?")[0],
    });
    return reply.status(500).send({ error: "服务器内部错误" });
  });

  app.setNotFoundHandler((_request, reply) => {
    return reply.status(404).send({ error: "接口不存在" });
  });

  app.get("/health", async () => ({ ok: true }));

  app.get<{ Params: { uploadId: string } }>("/api/collab/upload-progress/:uploadId", async (request) => {
    await requireUser(request, verifier);
    return { progress: uploadProgress.get(request.params.uploadId) };
  });

  app.get<{ Querystring: { scope?: string } }>("/api/collab/rooms", async (request) => {
    const user = await requireUser(request, verifier);
    const scope = request.query.scope ?? "public";
    if (scope === "mine" || scope === "joined") {
      const claimed = roomManager.claimOrphanedRoomsForUser(user, userStore);
      if (claimed.length > 0) {
        syncClaimedRooms(claimed);
        logger.info("room", "已自动认领无主房间", { userId: user.id, count: claimed.length });
      }
    }
    const summaries =
      scope === "mine"
        ? roomManager.listRoomsByOwner(user.id)
        : scope === "joined"
          ? roomManager.listRoomsByMember(user.id)
          : roomManager.listPublicRooms();
    return {
      rooms: summaries.map((summary) => ({
        ...summary,
        ownerName: userStore.getUser(summary.ownerId)?.name ?? "",
        onlineCount: registry.onlineCount(summary.roomId),
      })),
    };
  });

  app.get<{ Params: { roomId: string } }>("/api/collab/rooms/:roomId", async (request) => {
    const user = await requireUser(request, verifier);
    const room = roomManager.getRoom(request.params.roomId);
    if (!room) throw new RoomError(404, "房间不存在");
    const member = roomManager.requireMember(room, user.id);
    return { ...room.toHttpResponse(), you: { ...member } };
  });

  app.post("/api/collab/rooms", async (request) => {
    const progressId = getProgressId(request);
    try {
      const user = await requireUser(request, verifier);
      if (progressId) uploadProgress.set(progressId, 15, "服务器已收到画布，正在解析数据");
      const input = parseBody(createRoomSchema, request.body);
      if (progressId) {
        uploadProgress.set(progressId, 35, `画布校验通过（${input.stage.order.length} 个对象），正在生成房间`);
      }
      const room = roomManager.createRoom(user, input);
      if (progressId) uploadProgress.set(progressId, 85, "房间已保存，正在完成创建");
      logger.info("room", "创建房间", {
        roomId: room.roomId,
        roomCode: room.data.roomCode,
        title: room.data.title,
        ownerId: user.id,
        listed: room.data.listed,
        inviteRequired: room.data.inviteRequired,
        defaultRole: room.data.defaultRole,
        editPolicy: room.data.editPolicy,
        hasPassword: room.data.passwordHash !== null,
      });
      if (progressId) uploadProgress.set(progressId, 100, "房间创建成功", "success");
      return { ...room.toHttpResponse(), you: { ...room.data.members[0] } };
    } catch (error) {
      if (progressId) {
        uploadProgress.fail(progressId, error instanceof Error ? error.message : "创建房间失败");
      }
      throw error;
    }
  });

  app.patch<{ Params: { roomId: string } }>("/api/collab/rooms/:roomId", async (request) => {
    const user = await requireUser(request, verifier);
    const input = parseBody(updateRoomSchema, request.body);
    const room = roomManager.updateSettings(request.params.roomId, user.id, input);
    logger.info("room", "更新房间设置", {
      roomId: room.roomId,
      userId: user.id,
      fields: Object.keys(input).join(","),
    });
    registry.broadcast(room.roomId, { type: "room_update", room: room.toSummary() });
    return room.toHttpResponse();
  });

  app.post("/api/collab/rooms/join", async (request) => {
    const user = await requireUser(request, verifier);
    const input = parseBody(joinRoomSchema, request.body);
    if (!input.roomId && !input.roomCode && !input.inviteCode) {
      throw new RoomError(400, "请提供房间号或邀请码");
    }
    const claimed = roomManager.claimOrphanedRoomsForUser(user, userStore);
    if (claimed.length > 0) syncClaimedRooms(claimed);
    const { room, member, created, updated } = roomManager.joinRoom(user, input);
    logger.info("room", created ? "加入房间（新增成员）" : "加入房间", {
      roomId: room.roomId,
      roomCode: room.data.roomCode,
      userId: user.id,
      role: member.role,
    });
    if (created) {
      registry.broadcast(room.roomId, { type: "member_update", member: { ...member } });
      registry.broadcast(room.roomId, { type: "room_update", room: room.toSummary() });
    } else if (updated) {
      registry.syncMember(room.roomId, member);
    }
    return { ...room.toHttpResponse(), you: { ...member } };
  });

  app.post<{ Params: { roomId: string } }>("/api/collab/rooms/:roomId/edit-requests", async (request) => {
    const user = await requireUser(request, verifier);
    const input = parseBody(editRequestSchema, request.body ?? {});
    const { room, request: editRequest } = roomManager.createEditRequest(
      request.params.roomId,
      user,
      input.message ?? "",
    );
    logger.info("room", "申请编辑权限", {
      roomId: room.roomId,
      userId: user.id,
      requestId: editRequest.id,
    });
    registry.broadcast(room.roomId, { type: "edit_request", request: { ...editRequest } });
    return { request: editRequest };
  });

  app.post<{ Params: { roomId: string; requestId: string } }>(
    "/api/collab/rooms/:roomId/edit-requests/:requestId/resolve",
    async (request) => {
      const user = await requireUser(request, verifier);
      const input = parseBody(resolveEditRequestSchema, request.body);
      const { room, request: editRequest, member } = roomManager.resolveEditRequest(
        request.params.roomId,
        user.id,
        request.params.requestId,
        input.approve,
      );
      logger.info("room", input.approve ? "批准编辑权限" : "拒绝编辑权限", {
        roomId: room.roomId,
        resolverId: user.id,
        targetUserId: editRequest.userId,
        requestId: editRequest.id,
      });
      registry.broadcast(room.roomId, { type: "edit_request", request: { ...editRequest } });
      if (member) {
        registry.syncMember(room.roomId, member);
      }
      return { request: editRequest, member };
    },
  );

  app.patch<{ Params: { roomId: string; userId: string } }>(
    "/api/collab/rooms/:roomId/members/:userId",
    async (request) => {
      const user = await requireUser(request, verifier);
      const input = parseBody(memberRoleSchema, request.body);
      const member = roomManager.setMemberRole(request.params.roomId, user.id, request.params.userId, input.role);
      logger.info("room", "修改成员角色", {
        roomId: request.params.roomId,
        operatorId: user.id,
        targetUserId: member.userId,
        role: member.role,
      });
      registry.syncMember(request.params.roomId, member);
      return { member };
    },
  );

  app.post<{ Params: { roomId: string } }>("/api/collab/rooms/:roomId/reconcile", async (request) => {
    const user = await requireUser(request, verifier);
    const input = parseBody(reconcileSchema, request.body);
    const result = roomManager.reconcileRoom(request.params.roomId, user.id, input);
    if (result.changed && result.delta) {
      const opId = input.opId || `reconcile-${crypto.randomUUID()}`;
      registry.broadcast(request.params.roomId, {
        type: "op",
        version: result.version,
        delta: result.delta,
        from: user.id,
        opId,
      });
      logger.info("room", "离线重连合并", {
        roomId: request.params.roomId,
        userId: user.id,
        version: result.version,
        conflicts: result.conflicts.length,
      });
    }
    return result;
  });

  app.post<{ Params: { roomId: string } }>("/api/collab/rooms/:roomId/conflicts/resolve", async (request) => {
    const user = await requireUser(request, verifier);
    const input = parseBody(resolveConflictsSchema, request.body);
    const result = roomManager.resolveConflicts(request.params.roomId, user.id, input);
    if (result.ok && result.changed && result.delta) {
      const opId = input.opId || `resolve-${crypto.randomUUID()}`;
      registry.broadcast(request.params.roomId, {
        type: "op",
        version: result.version,
        delta: result.delta,
        from: user.id,
        opId,
      });
      logger.info("room", "解决合并冲突", {
        roomId: request.params.roomId,
        userId: user.id,
        version: result.version,
        decisions: input.decisions.length,
      });
    }
    return result;
  });

  app.get<{ Params: { roomId: string } }>("/api/collab/rooms/:roomId/chat", async (request) => {
    const user = await requireUser(request, verifier);
    const room = roomManager.getRoom(request.params.roomId);
    if (!room) throw new RoomError(404, "房间不存在");
    roomManager.requireMember(room, user.id);
    return { messages: roomManager.listChat(room.roomId) };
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
      logger.info("room", "上传附件", {
        roomId: room.roomId,
        userId: user.id,
        attachmentId,
        bytes: data.length,
        contentType,
      });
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
