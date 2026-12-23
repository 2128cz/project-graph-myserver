import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AttachmentStore } from "../attachments/AttachmentStore";
import type { AuthUser, AuthVerifier } from "../auth/session";
import type { BackupStore } from "../backups/BackupStore";
import { requireUser } from "../collab/httpApp";
import type { ServerConfig } from "../config";
import { logger } from "../logger";
import type { PresenceRegistry } from "../presence/PresenceRegistry";
import type { ReleaseStore } from "../releases/ReleaseStore";
import type { Room } from "../rooms/Room";
import type { RoomManager } from "../rooms/RoomManager";
import { RoomError } from "../rooms/RoomManager";
import type { StatsCollector } from "../stats/StatsCollector";
import type { UserStore } from "../users/UserStore";
import { PORTAL_PAGE_HTML } from "../web/portalPage";
import { resolvePublicUrls } from "../web/publicUrl";

export interface AdminRouteDeps {
  config: ServerConfig;
  verifier: AuthVerifier;
  roomManager: RoomManager;
  attachmentStore: AttachmentStore;
  backupStore: BackupStore;
  registry: PresenceRegistry;
  userStore: UserStore;
  releaseStore: ReleaseStore;
  stats: StatsCollector;
}

const resetPasswordSchema = z.object({
  newPassword: z.string().min(8).max(128).optional(),
});

const updateUserSchema = z.object({
  disabled: z.boolean().optional(),
  role: z.enum(["admin", "user"]).optional(),
  name: z.string().min(1).max(64).optional(),
});

const updateOwnRoomSchema = z.object({
  title: z.string().min(1).max(100).optional(),
  description: z.string().max(500).optional(),
  listed: z.boolean().optional(),
});

const transferOwnerSchema = z.object({ userId: z.string().min(1).max(128) });

const releaseVersionSchema = z
  .string()
  .trim()
  .max(65)
  .regex(/^v?[0-9A-Za-z][0-9A-Za-z._+-]{0,63}$/, "版本号格式不正确");

const releaseUploadQuerySchema = z.object({
  notes: z.string().max(4000).optional(),
  version: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    releaseVersionSchema.optional(),
  ),
});

const releaseUpdateSchema = z
  .object({
    notes: z.string().max(4000).optional(),
    version: z.union([releaseVersionSchema, z.literal(""), z.null()]).optional(),
  })
  .refine((value) => value.notes !== undefined || value.version !== undefined, { message: "没有可更新的字段" });

const PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";

function generatePassword(): string {
  let value = "";
  for (let i = 0; i < 14; i++) value += PASSWORD_ALPHABET[crypto.randomInt(PASSWORD_ALPHABET.length)];
  return value;
}

function parseBody<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new RoomError(400, "请求格式不正确");
  return result.data;
}

function parseJsonBody(value: unknown): unknown {
  if (value === undefined || value === null) return {};
  if (Buffer.isBuffer(value)) {
    const text = value.toString("utf8").trim();
    if (!text) return {};
    try {
      return JSON.parse(text);
    } catch {
      throw new RoomError(400, "请求格式不正确");
    }
  }
  if (typeof value === "string") {
    if (!value.trim()) return {};
    try {
      return JSON.parse(value);
    } catch {
      throw new RoomError(400, "请求格式不正确");
    }
  }
  return value;
}

function roomAdminInfo(room: Room, deps: AdminRouteDeps) {
  const stageBytes = Buffer.byteLength(JSON.stringify(room.data.stage), "utf8");
  const attachmentBytes = deps.attachmentStore.totalBytes(room.roomId);
  return {
    ...room.toSummary(),
    inviteCode: room.data.inviteCode,
    ownerName: deps.userStore.getUser(room.data.ownerId)?.name ?? "",
    onlineCount: deps.registry.onlineCount(room.roomId),
    stageBytes,
    attachmentBytes,
    totalBytes: stageBytes + attachmentBytes,
    members: room.data.members.map((member) => ({ ...member })),
    presences: deps.registry.list(room.roomId).map((presence) => ({ ...presence })),
    editRequests: room.data.editRequests.map((item) => ({ ...item })),
  };
}

function roomUserInfo(room: Room, deps: AdminRouteDeps) {
  const stageBytes = Buffer.byteLength(JSON.stringify(room.data.stage), "utf8");
  const attachmentBytes = deps.attachmentStore.totalBytes(room.roomId);
  return {
    ...room.toSummary(),
    inviteCode: room.data.inviteCode,
    ownerName: deps.userStore.getUser(room.data.ownerId)?.name ?? "",
    onlineCount: deps.registry.onlineCount(room.roomId),
    stageBytes,
    attachmentBytes,
    totalBytes: stageBytes + attachmentBytes,
    members: room.data.members.map((member) => ({ ...member })),
    presences: deps.registry.list(room.roomId).map((presence) => ({ ...presence })),
    backups: deps.backupStore.list(room.roomId),
    pendingEditRequests: room.data.editRequests.filter((item) => item.status === "pending").length,
  };
}

export function registerAdminAndPublicRoutes(app: FastifyInstance, deps: AdminRouteDeps): void {
  const { config, verifier, roomManager, attachmentStore, registry, userStore, releaseStore, stats } = deps;

  async function requireAdmin(request: FastifyRequest): Promise<AuthUser> {
    const user = await requireUser(request, verifier);
    if (!userStore.isAdmin(user.id)) throw new RoomError(403, "需要管理员权限");
    return user;
  }

  app.get("/", async (_request, reply) => {
    reply.type("text/html; charset=utf-8");
    return PORTAL_PAGE_HTML;
  });

  app.get("/admin", async (_request, reply) => {
    reply.type("text/html; charset=utf-8");
    return PORTAL_PAGE_HTML;
  });

  app.get("/register", async (_request, reply) => {
    reply.type("text/html; charset=utf-8");
    return PORTAL_PAGE_HTML;
  });

  app.get("/downloads", async (_request, reply) => {
    reply.type("text/html; charset=utf-8");
    return PORTAL_PAGE_HTML;
  });

  app.get("/api/public/info", async (request) => {
    const urls = resolvePublicUrls(config, { protocol: request.protocol, headers: request.headers });
    return {
      name: config.serverName,
      serverName: config.serverName,
      authMode: config.authMode,
      localAuthEnabled: config.authMode !== "remote",
      registrationOpen: config.authMode !== "remote",
      hasUsers: userStore.listUsers().length > 0,
      downloads: releaseStore.list(),
      apiBaseUrl: urls.apiBaseUrl,
      collabBaseUrl: urls.collabBaseUrl,
    };
  });

  app.get("/api/public/rooms", async () => ({
    rooms: roomManager.listPublicRooms().map((summary) => ({
      ...summary,
      ownerName: userStore.getUser(summary.ownerId)?.name ?? "",
      onlineCount: registry.onlineCount(summary.roomId),
    })),
  }));

  app.get<{ Params: { filename: string } }>("/downloads/:filename", async (request, reply) => {
    const filename = decodeURIComponent(request.params.filename);
    const file = releaseStore.read(filename);
    if (!file) throw new RoomError(404, "文件不存在");
    reply.header("content-type", "application/octet-stream");
    reply.header("content-length", String(file.size));
    reply.header("content-disposition", `attachment; filename="${filename.replace(/"/g, "_")}"`);
    return reply.send(file.data);
  });

  app.get("/api/admin/me", async (request) => {
    const user = await requireAdmin(request);
    return { user, meta: userStore.getUser(user.id) };
  });

  app.get("/api/admin/stats", async (request) => {
    await requireAdmin(request);
    const rooms = roomManager.listAllRooms().map((room) => roomAdminInfo(room, deps));
    const traffic = stats.snapshot();
    const totalRoomBytes = rooms.reduce((sum, room) => sum + room.totalBytes, 0);
    const totalReleaseBytes = releaseStore
      .list()
      .filter((file) => file.available)
      .reduce((sum, file) => sum + file.size, 0);
    return {
      server: {
        ...traffic,
        connections: registry.totalConnections() || traffic.connections,
        roomCount: rooms.length,
        userCount: userStore.listUsers().length,
        onlineRooms: rooms.filter((room) => room.onlineCount > 0).length,
        totalRoomBytes,
        totalReleaseBytes,
        totalStorageBytes: totalRoomBytes + totalReleaseBytes,
        uptimeSec: traffic.uptimeSec,
      },
      rooms: rooms.sort((a, b) => b.updatedAt - a.updatedAt),
    };
  });

  app.get("/api/admin/rooms", async (request) => {
    await requireAdmin(request);
    return { rooms: roomManager.listAllRooms().map((room) => roomAdminInfo(room, deps)) };
  });

  app.post<{ Params: { roomId: string } }>("/api/admin/rooms/:roomId/owner", async (request) => {
    await requireAdmin(request);
    const input = parseBody(transferOwnerSchema, parseJsonBody(request.body));
    const target = userStore.getUser(input.userId);
    if (!target) throw new RoomError(404, "目标用户不存在");
    const before = roomManager.getRoom(request.params.roomId);
    const oldOwnerId = before?.data.ownerId;
    const room = roomManager.transferOwner(request.params.roomId, {
      id: target.userId,
      name: target.name,
      email: target.email,
    });
    if (oldOwnerId && oldOwnerId !== target.userId) {
      const oldOwner = room.findMember(oldOwnerId);
      if (oldOwner) registry.syncMember(room.roomId, oldOwner);
    }
    const newOwner = room.findMember(target.userId);
    if (newOwner) registry.syncMember(room.roomId, newOwner);
    registry.broadcast(room.roomId, { type: "room_update", room: room.toSummary() });
    return roomAdminInfo(room, deps);
  });

  app.delete<{ Params: { roomId: string } }>("/api/admin/rooms/:roomId", async (request) => {
    await requireAdmin(request);
    const room = roomManager.deleteRoom(request.params.roomId);
    if (!room) throw new RoomError(404, "房间不存在");
    logger.info("admin", "删除房间", { roomId: room.roomId, title: room.data.title });
    attachmentStore.deleteRoom(request.params.roomId);
    deps.backupStore.deleteRoom(request.params.roomId);
    registry.broadcast(request.params.roomId, { type: "error", message: "房间已被管理员删除" });
    registry.closeRoom(request.params.roomId);
    return { ok: true };
  });

  function requireOwnedRoom(roomId: string, userId: string): Room {
    const room = roomManager.getRoom(roomId);
    if (!room) throw new RoomError(404, "房间不存在");
    roomManager.requireOwner(room, userId);
    return room;
  }

  app.get("/api/user/me", async (request) => {
    const user = await requireUser(request, verifier);
    const meta = userStore.getUser(user.id) ?? userStore.ensureUser(user);
    return { user, meta, isAdmin: (meta.role === "admin" || meta.role === "superadmin") && !meta.disabled };
  });

  app.get("/api/user/rooms", async (request) => {
    const user = await requireUser(request, verifier);
    const rooms = roomManager
      .listAllRooms()
      .filter((room) => room.data.ownerId === user.id)
      .sort((a, b) => b.data.updatedAt - a.data.updatedAt)
      .map((room) => roomUserInfo(room, deps));
    return { rooms };
  });

  app.patch<{ Params: { roomId: string } }>("/api/user/rooms/:roomId", async (request) => {
    const user = await requireUser(request, verifier);
    const input = parseBody(updateOwnRoomSchema, parseJsonBody(request.body));
    if (input.title === undefined && input.description === undefined && input.listed === undefined) {
      throw new RoomError(400, "没有需要更新的字段");
    }
    const room = requireOwnedRoom(request.params.roomId, user.id);
    const updated = roomManager.updateSettings(room.roomId, user.id, input);
    logger.info("user", "用户更新画布", {
      roomId: updated.roomId,
      userId: user.id,
      fields: Object.keys(input).join(","),
    });
    registry.broadcast(updated.roomId, { type: "room_update", room: updated.toSummary() });
    return roomUserInfo(updated, deps);
  });

  app.delete<{ Params: { roomId: string } }>("/api/user/rooms/:roomId", async (request) => {
    const user = await requireUser(request, verifier);
    const room = requireOwnedRoom(request.params.roomId, user.id);
    roomManager.deleteRoom(room.roomId);
    attachmentStore.deleteRoom(room.roomId);
    deps.backupStore.deleteRoom(room.roomId);
    logger.info("user", "用户删除画布", { roomId: room.roomId, title: room.data.title, userId: user.id });
    registry.broadcast(room.roomId, { type: "error", message: "房间已被房主删除" });
    registry.closeRoom(room.roomId);
    return { ok: true };
  });

  app.get<{ Params: { roomId: string } }>("/api/user/rooms/:roomId/backups", async (request) => {
    const user = await requireUser(request, verifier);
    const room = requireOwnedRoom(request.params.roomId, user.id);
    return { backups: deps.backupStore.list(room.roomId) };
  });

  app.post<{ Params: { roomId: string } }>("/api/user/rooms/:roomId/backups", async (request) => {
    const user = await requireUser(request, verifier);
    const room = requireOwnedRoom(request.params.roomId, user.id);
    const backup = deps.backupStore.createBackup(room, {
      id: user.id,
      name: userStore.getUser(user.id)?.name || user.name,
    });
    logger.info("user", "创建服务器备份", {
      roomId: room.roomId,
      roomCode: room.data.roomCode,
      backupId: backup.backupId,
      version: backup.version,
      bytes: backup.size,
      userId: user.id,
    });
    return { backup };
  });

  app.get<{ Params: { roomId: string; backupId: string } }>(
    "/api/user/rooms/:roomId/backups/:backupId",
    async (request, reply) => {
      const user = await requireUser(request, verifier);
      const room = requireOwnedRoom(request.params.roomId, user.id);
      const backup = deps.backupStore.readRaw(room.roomId, request.params.backupId);
      if (!backup) throw new RoomError(404, "备份不存在");
      const filename = `backup-${room.data.roomCode}-v${backup.meta.version}-${backup.meta.backupId}.json`;
      reply.header("content-type", "application/json; charset=utf-8");
      reply.header("content-disposition", `attachment; filename="${filename}"`);
      return reply.send(backup.data);
    },
  );

  app.delete<{ Params: { roomId: string; backupId: string } }>(
    "/api/user/rooms/:roomId/backups/:backupId",
    async (request) => {
      const user = await requireUser(request, verifier);
      const room = requireOwnedRoom(request.params.roomId, user.id);
      if (!deps.backupStore.delete(room.roomId, request.params.backupId)) {
        throw new RoomError(404, "备份不存在");
      }
      logger.info("user", "删除服务器备份", {
        roomId: room.roomId,
        backupId: request.params.backupId,
        userId: user.id,
      });
      return { ok: true };
    },
  );

  app.get("/api/admin/users", async (request) => {
    await requireAdmin(request);
    const allRooms = roomManager.listAllRooms();
    const users = userStore.listUsers().map((meta) => {
      const rooms = allRooms
        .filter((room) => room.data.ownerId === meta.userId)
        .map((room) => roomAdminInfo(room, deps));
      return {
        ...meta,
        localAccount: userStore.hasLocalAccount(meta.userId),
        roomCount: rooms.length,
        totalBytes: rooms.reduce((sum, room) => sum + room.totalBytes, 0),
        rooms: rooms.map((room) => ({
          roomId: room.roomId,
          roomCode: room.roomCode,
          title: room.title,
          totalBytes: room.totalBytes,
          listed: room.listed,
          onlineCount: room.onlineCount,
          updatedAt: room.updatedAt,
        })),
      };
    });
    return { users };
  });

  app.post<{ Params: { userId: string } }>("/api/admin/users/:userId/reset-password", async (request) => {
    const actor = await requireAdmin(request);
    const input = parseBody(resetPasswordSchema, parseJsonBody(request.body));
    const generated = !input.newPassword;
    const password = input.newPassword ?? generatePassword();
    await userStore.resetLocalPassword(actor.id, request.params.userId, password);
    logger.info("admin", "重置用户密码", { userId: request.params.userId, actorId: actor.id, generated });
    verifier.clear?.();
    return { ok: true, generated, temporaryPassword: generated ? password : undefined };
  });

  app.patch<{ Params: { userId: string } }>("/api/admin/users/:userId", async (request) => {
    const actor = await requireAdmin(request);
    const input = parseBody(updateUserSchema, parseJsonBody(request.body));
    if (input.disabled === undefined && input.role === undefined && input.name === undefined) {
      throw new RoomError(400, "没有需要更新的字段");
    }
    const updated = userStore.updateUser(actor.id, request.params.userId, input);
    logger.info("admin", "更新用户信息", {
      userId: request.params.userId,
      actorId: actor.id,
      fields: Object.keys(input).join(","),
      role: input.role,
      disabled: input.disabled,
    });
    verifier.clear?.();
    return { user: updated };
  });

  app.get("/api/admin/releases", async (request) => {
    await requireAdmin(request);
    return { releases: releaseStore.list() };
  });

  app.put<{ Params: { filename: string } }>(
    "/api/admin/releases/:filename",
    { bodyLimit: config.maxReleaseBytes + 1024 * 1024 },
    async (request) => {
      await requireAdmin(request);
      const filename = decodeURIComponent(request.params.filename);
      const raw = request.body;
      let data: Buffer;
      if (Buffer.isBuffer(raw)) data = raw;
      else if (raw instanceof Uint8Array) data = Buffer.from(raw);
      else if (typeof raw === "string") data = Buffer.from(raw);
      else throw new RoomError(400, "请以 application/octet-stream 上传文件");
      if (data.length === 0) throw new RoomError(400, "上传内容为空");
      if (data.length > config.maxReleaseBytes) throw new RoomError(413, "文件过大");
      const query = releaseUploadQuerySchema.safeParse(request.query);
      if (!query.success) throw new RoomError(400, "更新说明或版本号格式不正确");
      try {
        const release = releaseStore.save(filename, data, {
          notes: query.data.notes,
          version: query.data.version,
        });
        logger.info("admin", "上传客户端安装包", {
          filename,
          bytes: data.length,
          hasNotes: Boolean(release.notes),
          hasVersion: Boolean(release.version),
        });
        return { release };
      } catch (error) {
        throw new RoomError(400, error instanceof Error ? error.message : "文件名不合法");
      }
    },
  );

  app.patch<{ Params: { filename: string } }>("/api/admin/releases/:filename", async (request) => {
    await requireAdmin(request);
    const filename = decodeURIComponent(request.params.filename);
    const input = parseBody(releaseUpdateSchema, parseJsonBody(request.body));
    let release;
    try {
      release = releaseStore.updateMeta(filename, input);
    } catch (error) {
      throw new RoomError(400, error instanceof Error ? error.message : "版本号格式不正确");
    }
    if (!release) throw new RoomError(404, "版本记录不存在");
    logger.info("admin", "更新客户端版本信息", {
      filename,
      fields: Object.keys(input).join(","),
    });
    return { release };
  });

  app.delete<{ Params: { filename: string } }>("/api/admin/releases/:filename/record", async (request) => {
    await requireAdmin(request);
    const filename = decodeURIComponent(request.params.filename);
    if (!releaseStore.deleteRecord(filename)) throw new RoomError(404, "版本记录不存在");
    logger.info("admin", "删除客户端版本记录", { filename });
    return { ok: true };
  });

  app.delete<{ Params: { filename: string } }>("/api/admin/releases/:filename", async (request) => {
    await requireAdmin(request);
    const filename = decodeURIComponent(request.params.filename);
    const release = releaseStore.deleteBinary(filename);
    if (!release) throw new RoomError(404, "文件不存在");
    logger.info("admin", "删除客户端安装包并保留版本记录", { filename });
    return { ok: true, release };
  });
}
