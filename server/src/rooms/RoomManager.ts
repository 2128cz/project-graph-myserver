import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { AuthUser } from "../auth/session";
import { ensureDir, readJsonFile, writeJsonFileAtomic } from "../storage/jsonStore";
import { ChatStore, type ChatMessage } from "./ChatStore";
import {
  Room,
  canEditRole,
  normalizeRoomData,
  type CollabMember,
  type EditPolicy,
  type EditRequest,
  type JoinRole,
  type ProjectReferences,
  type RoomData,
  type RoomSettingsPatch,
  type RoomSummary,
} from "./Room";
import { hashRoomPassword, verifyRoomPassword } from "./roomPassword";
import { isStageMapDoc, isValidDelta, patchStageMap, type StageMapDoc } from "./stageMap";

export class RoomError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "RoomError";
  }
}

export interface CreateRoomInput {
  stage: StageMapDoc;
  tags: string[];
  references: ProjectReferences;
  title?: string;
  description?: string;
  roomCode?: string;
  listed?: boolean;
  inviteRequired?: boolean;
  password?: string | null;
  defaultRole?: JoinRole;
  editPolicy?: EditPolicy;
}

export interface JoinRoomOptions {
  roomId?: string;
  roomCode?: string;
  inviteCode?: string;
  password?: string;
}

export interface JoinRoomResult {
  room: Room;
  member: CollabMember;
  created: boolean;
}

export type OpResult =
  | { ok: true; version: number }
  | {
      ok: false;
      kind: "conflict" | "rejected";
      reason: string;
      serverVersion: number;
      snapshot?: { stage: StageMapDoc; tags: string[]; references: ProjectReferences };
    };

const INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ROOM_CODE_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";
const ROOM_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROOM_CODE_RE = /^[a-zA-Z0-9_-]{3,32}$/;

function randomCode(alphabet: string, length: number): string {
  let code = "";
  for (let i = 0; i < length; i++) {
    code += alphabet[crypto.randomInt(alphabet.length)];
  }
  return code;
}

function createInviteCode(): string {
  return randomCode(INVITE_ALPHABET, 8);
}

function normalizeRoomCode(code: string): string {
  const value = code.trim().toLowerCase();
  if (!ROOM_CODE_RE.test(value)) {
    throw new RoomError(400, "房间号需为 3-32 位字母、数字、短横线或下划线");
  }
  return value;
}

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly inviteIndex = new Map<string, string>();
  private readonly codeIndex = new Map<string, string>();
  private readonly roomsDir: string;
  private readonly chats: ChatStore;

  constructor(dataDir: string) {
    this.roomsDir = path.join(dataDir, "rooms");
    ensureDir(this.roomsDir);
    this.chats = new ChatStore(dataDir);
    this.loadRooms();
  }

  private loadRooms(): void {
    for (const file of fs.readdirSync(this.roomsDir)) {
      if (!file.endsWith(".json")) continue;
      let raw: RoomData | null = null;
      try {
        raw = readJsonFile<RoomData>(path.join(this.roomsDir, file));
      } catch {
        continue;
      }
      if (!raw || !ROOM_ID_RE.test(raw.roomId) || !isStageMapDoc(raw.stage)) continue;
      const data = normalizeRoomData(raw);
      if (this.codeIndex.has(data.roomCode) && this.codeIndex.get(data.roomCode) !== data.roomId) {
        let candidate = "room-" + data.roomId.slice(0, 8);
        let index = 1;
        while (this.codeIndex.has(candidate) && this.codeIndex.get(candidate) !== data.roomId) {
          candidate = "room-" + data.roomId.slice(0, 8) + "-" + index++;
        }
        data.roomCode = candidate;
      }
      const room = new Room(data);
      this.rooms.set(room.roomId, room);
      this.inviteIndex.set(room.data.inviteCode, room.roomId);
      this.codeIndex.set(room.data.roomCode, room.roomId);
      if (raw.roomCode !== data.roomCode || raw.title !== data.title) {
        this.persist(room);
      }
    }
  }

  private persist(room: Room): void {
    writeJsonFileAtomic(path.join(this.roomsDir, room.roomId + ".json"), room.data);
  }

  private generateRoomCode(): string {
    for (let attempt = 0; attempt < 50; attempt++) {
      const code = "r-" + randomCode(ROOM_CODE_ALPHABET, 6);
      if (!this.codeIndex.has(code)) return code;
    }
    return "r-" + crypto.randomUUID().slice(0, 12);
  }

  createRoom(user: AuthUser, input: CreateRoomInput): Room {
    if (!isStageMapDoc(input.stage)) {
      throw new RoomError(400, "stage 格式不正确");
    }
    let inviteCode = createInviteCode();
    while (this.inviteIndex.has(inviteCode)) {
      inviteCode = createInviteCode();
    }
    let roomCode: string;
    if (input.roomCode !== undefined && input.roomCode.trim() !== "") {
      roomCode = normalizeRoomCode(input.roomCode);
      if (this.codeIndex.has(roomCode)) throw new RoomError(409, "房间号已被占用");
    } else {
      roomCode = this.generateRoomCode();
    }
    const title = (input.title ?? "").trim().slice(0, 100) || "未命名画布";
    const description = (input.description ?? "").trim().slice(0, 500);
    const password = input.password ?? null;
    if (password !== null && password.length > 128) throw new RoomError(400, "房间密码过长");
    const now = Date.now();
    const member: CollabMember = {
      userId: user.id,
      role: "owner",
      name: user.name,
      email: user.email,
    };
    const roomId = crypto.randomUUID();
    const data: RoomData = {
      roomId,
      inviteCode,
      ownerId: user.id,
      version: 0,
      stage: input.stage,
      tags: [...input.tags],
      references: input.references,
      members: [member],
      createdAt: now,
      updatedAt: now,
      title,
      description,
      roomCode,
      listed: input.listed === true,
      inviteRequired: input.inviteRequired !== false,
      passwordHash: password ? hashRoomPassword(password) : null,
      defaultRole: input.defaultRole === "viewer" ? "viewer" : "editor",
      editPolicy: input.editPolicy ?? "invite",
      editRequests: [],
    };
    const room = new Room(data);
    this.rooms.set(roomId, room);
    this.inviteIndex.set(inviteCode, roomId);
    this.codeIndex.set(roomCode, roomId);
    this.persist(room);
    return room;
  }

  private findRoomForJoin(options: JoinRoomOptions): Room {
    if (options.roomId) {
      const room = this.rooms.get(options.roomId.trim());
      if (!room) throw new RoomError(404, "房间不存在");
      return room;
    }
    if (options.inviteCode !== undefined) {
      const inviteCode = options.inviteCode.trim().toUpperCase();
      if (!inviteCode) throw new RoomError(400, "请输入邀请码");
      const roomId = this.inviteIndex.get(inviteCode);
      const room = roomId ? this.rooms.get(roomId) : undefined;
      if (!room) throw new RoomError(404, "邀请码无效");
      return room;
    }
    if (options.roomCode !== undefined) {
      const roomCode = options.roomCode.trim().toLowerCase();
      if (!roomCode) throw new RoomError(400, "请输入房间号");
      const roomId = this.codeIndex.get(roomCode);
      const room = roomId ? this.rooms.get(roomId) : undefined;
      if (!room) throw new RoomError(404, "房间号不存在");
      return room;
    }
    throw new RoomError(400, "请提供房间号或邀请码");
  }

  joinRoom(user: AuthUser, options: JoinRoomOptions): JoinRoomResult {
    const room = this.findRoomForJoin(options);
    let member = room.findMember(user.id);
    if (member) {
      if (member.name !== user.name || member.email !== user.email) {
        member.name = user.name;
        member.email = user.email;
        room.data.updatedAt = Date.now();
        this.persist(room);
      }
      return { room, member, created: false };
    }
    const usedInviteCode = Boolean(options.inviteCode !== undefined && options.inviteCode.trim() !== "");
    if (room.data.inviteRequired && !usedInviteCode) {
      const byRoomCode = options.roomCode !== undefined || options.roomId !== undefined;
      if (byRoomCode && room.data.listed) {
        // 公开列出的房间允许凭房间号直接加入
      } else {
        throw new RoomError(403, "该房间需要邀请码");
      }
    }
    if (room.data.passwordHash) {
      if (!options.password || !verifyRoomPassword(options.password, room.data.passwordHash)) {
        throw new RoomError(403, "房间密码错误");
      }
    }
    const role: JoinRole = room.data.editPolicy === "open" ? "editor" : room.data.defaultRole;
    member = {
      userId: user.id,
      role,
      name: user.name,
      email: user.email,
    };
    room.data.members.push(member);
    room.data.updatedAt = Date.now();
    this.persist(room);
    return { room, member, created: true };
  }

  joinByInvite(user: AuthUser, rawInviteCode: string): { room: Room; member: CollabMember } {
    const inviteCode = rawInviteCode.trim().toUpperCase();
    if (!inviteCode) throw new RoomError(400, "请输入邀请码");
    const { room, member } = this.joinRoom(user, { inviteCode });
    return { room, member };
  }

  getRoom(roomId: string): Room | undefined {
    return this.rooms.get(roomId);
  }

  requireMember(room: Room, userId: string): CollabMember {
    const member = room.findMember(userId);
    if (!member) throw new RoomError(403, "你不是该房间成员");
    return member;
  }

  requireOwner(room: Room, userId: string): CollabMember {
    const member = this.requireMember(room, userId);
    if (member.role !== "owner") throw new RoomError(403, "只有房主可以执行此操作");
    return member;
  }

  updateSettings(roomId: string, actorId: string, patch: RoomSettingsPatch, isAdmin = false): Room {
    const room = this.rooms.get(roomId);
    if (!room) throw new RoomError(404, "房间不存在");
    if (!isAdmin) this.requireOwner(room, actorId);
    if (patch.roomCode !== undefined) {
      const nextCode = normalizeRoomCode(patch.roomCode);
      const existing = this.codeIndex.get(nextCode);
      if (existing && existing !== room.roomId) throw new RoomError(409, "房间号已被占用");
      this.codeIndex.delete(room.data.roomCode);
      room.data.roomCode = nextCode;
      this.codeIndex.set(nextCode, room.roomId);
    }
    if (patch.title !== undefined) {
      const title = patch.title.trim().slice(0, 100);
      if (!title) throw new RoomError(400, "画布标题不能为空");
      room.data.title = title;
    }
    if (patch.description !== undefined) {
      room.data.description = patch.description.trim().slice(0, 500);
    }
    if (patch.listed !== undefined) room.data.listed = patch.listed === true;
    if (patch.inviteRequired !== undefined) room.data.inviteRequired = patch.inviteRequired === true;
    if (patch.defaultRole === "editor" || patch.defaultRole === "viewer") {
      room.data.defaultRole = patch.defaultRole;
    }
    if (patch.editPolicy === "open" || patch.editPolicy === "request" || patch.editPolicy === "invite") {
      room.data.editPolicy = patch.editPolicy;
    }
    if (patch.password !== undefined) {
      if (patch.password === null || patch.password === "") {
        room.data.passwordHash = null;
      } else {
        if (patch.password.length > 128) throw new RoomError(400, "房间密码过长");
        room.data.passwordHash = hashRoomPassword(patch.password);
      }
    }
    room.data.updatedAt = Date.now();
    this.persist(room);
    return room;
  }

  deleteRoom(roomId: string): Room | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    this.rooms.delete(roomId);
    this.inviteIndex.delete(room.data.inviteCode);
    if (this.codeIndex.get(room.data.roomCode) === roomId) {
      this.codeIndex.delete(room.data.roomCode);
    }
    const file = path.join(this.roomsDir, roomId + ".json");
    if (fs.existsSync(file)) fs.unlinkSync(file);
    this.chats.delete(roomId);
    return room;
  }

  setMemberRole(roomId: string, actorId: string, targetUserId: string, role: "editor" | "viewer"): CollabMember {
    const room = this.rooms.get(roomId);
    if (!room) throw new RoomError(404, "房间不存在");
    this.requireOwner(room, actorId);
    const target = room.findMember(targetUserId);
    if (!target) throw new RoomError(404, "成员不存在");
    if (target.role === "owner") throw new RoomError(400, "不能修改房主权限");
    if (role !== "editor" && role !== "viewer") throw new RoomError(400, "无效的角色");
    target.role = role;
    room.data.updatedAt = Date.now();
    this.persist(room);
    return { ...target };
  }

  createEditRequest(roomId: string, user: AuthUser, message: string): { room: Room; request: EditRequest } {
    const room = this.rooms.get(roomId);
    if (!room) throw new RoomError(404, "房间不存在");
    const member = this.requireMember(room, user.id);
    if (canEditRole(member.role)) throw new RoomError(400, "你已有编辑权限");
    if (room.data.editPolicy !== "request") throw new RoomError(403, "该房间未开启编辑申请");
    const pending = room.data.editRequests.find((item) => item.userId === user.id && item.status === "pending");
    if (pending) throw new RoomError(409, "已提交申请，请等待房主处理");
    const request: EditRequest = {
      id: crypto.randomUUID(),
      userId: user.id,
      name: user.name,
      email: user.email,
      message: message.trim().slice(0, 300),
      status: "pending",
      createdAt: Date.now(),
    };
    room.data.editRequests.push(request);
    room.data.updatedAt = Date.now();
    this.persist(room);
    return { room, request };
  }

  resolveEditRequest(
    roomId: string,
    actorId: string,
    requestId: string,
    approve: boolean,
  ): { room: Room; request: EditRequest; member?: CollabMember } {
    const room = this.rooms.get(roomId);
    if (!room) throw new RoomError(404, "房间不存在");
    this.requireOwner(room, actorId);
    const request = room.data.editRequests.find((item) => item.id === requestId);
    if (!request) throw new RoomError(404, "申请不存在");
    if (request.status !== "pending") throw new RoomError(409, "申请已处理");
    request.status = approve ? "approved" : "rejected";
    request.resolvedAt = Date.now();
    let member: CollabMember | undefined;
    if (approve) {
      const target = room.findMember(request.userId);
      if (target && target.role !== "owner") {
        target.role = "editor";
        member = { ...target };
      }
    }
    room.data.updatedAt = Date.now();
    this.persist(room);
    return { room, request: { ...request }, member };
  }

  listPublicRooms(): RoomSummary[] {
    return [...this.rooms.values()]
      .filter((room) => room.data.listed)
      .map((room) => room.toSummary())
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  listRoomsByOwner(ownerId: string): RoomSummary[] {
    return [...this.rooms.values()]
      .filter((room) => room.data.ownerId === ownerId)
      .map((room) => room.toSummary())
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  listRoomsByMember(userId: string): RoomSummary[] {
    return [...this.rooms.values()]
      .filter((room) => room.data.members.some((member) => member.userId === userId))
      .map((room) => room.toSummary())
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  listAllRooms(): Room[] {
    return [...this.rooms.values()];
  }

  listChat(roomId: string): ChatMessage[] {
    return this.chats.list(roomId);
  }

  appendChat(roomId: string, message: ChatMessage): void {
    this.chats.append(roomId, message);
  }

  applyOp(roomId: string, userId: string, baseVersion: number, delta: unknown): OpResult {
    const room = this.rooms.get(roomId);
    if (!room) {
      return { ok: false, kind: "rejected", reason: "房间不存在", serverVersion: 0 };
    }
    const member = room.findMember(userId);
    if (!member) {
      return { ok: false, kind: "rejected", reason: "你不是该房间成员", serverVersion: room.version };
    }
    if (!canEditRole(member.role)) {
      return { ok: false, kind: "rejected", reason: "当前为只读权限，无法编辑", serverVersion: room.version };
    }
    if (baseVersion !== room.version) {
      return {
        ok: false,
        kind: "conflict",
        reason: "版本冲突",
        serverVersion: room.version,
        snapshot: {
          stage: structuredClone(room.data.stage),
          tags: [...room.data.tags],
          references: structuredClone(room.data.references),
        },
      };
    }
    if (!isValidDelta(delta)) {
      return { ok: false, kind: "rejected", reason: "无效的编辑操作", serverVersion: room.version };
    }
    let nextStage: StageMapDoc;
    try {
      nextStage = patchStageMap(room.data.stage, delta);
    } catch {
      return { ok: false, kind: "rejected", reason: "无效的编辑操作", serverVersion: room.version };
    }
    room.data.stage = nextStage;
    room.data.version += 1;
    room.data.updatedAt = Date.now();
    this.persist(room);
    return { ok: true, version: room.version };
  }
}
