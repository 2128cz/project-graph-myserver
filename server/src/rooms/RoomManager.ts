import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { AuthUser } from "../auth/session";
import { ensureDir, readJsonFile, writeJsonFileAtomic } from "../storage/jsonStore";
import { Room, canEditRole, type CollabMember, type ProjectReferences, type RoomData } from "./Room";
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
const ROOM_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function createInviteCode(): string {
  let code = "";
  for (let i = 0; i < 8; i++) {
    code += INVITE_ALPHABET[crypto.randomInt(INVITE_ALPHABET.length)];
  }
  return code;
}

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly inviteIndex = new Map<string, string>();
  private readonly roomsDir: string;

  constructor(dataDir: string) {
    this.roomsDir = path.join(dataDir, "rooms");
    ensureDir(this.roomsDir);
    this.loadRooms();
  }

  private loadRooms(): void {
    for (const file of fs.readdirSync(this.roomsDir)) {
      if (!file.endsWith(".json")) continue;
      const data = readJsonFile<RoomData>(path.join(this.roomsDir, file));
      if (!data || !ROOM_ID_RE.test(data.roomId) || !isStageMapDoc(data.stage)) continue;
      const room = new Room(data);
      this.rooms.set(room.roomId, room);
      this.inviteIndex.set(room.data.inviteCode, room.roomId);
    }
  }

  private persist(room: Room): void {
    writeJsonFileAtomic(path.join(this.roomsDir, `${room.roomId}.json`), room.data);
  }

  createRoom(user: AuthUser, input: CreateRoomInput): Room {
    if (!isStageMapDoc(input.stage)) {
      throw new RoomError(400, "stage 格式不正确");
    }
    let inviteCode = createInviteCode();
    while (this.inviteIndex.has(inviteCode)) {
      inviteCode = createInviteCode();
    }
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
    };
    const room = new Room(data);
    this.rooms.set(roomId, room);
    this.inviteIndex.set(inviteCode, roomId);
    this.persist(room);
    return room;
  }

  joinByInvite(user: AuthUser, rawInviteCode: string): { room: Room; member: CollabMember } {
    const inviteCode = rawInviteCode.trim().toUpperCase();
    if (!inviteCode) throw new RoomError(400, "请输入邀请码");
    const roomId = this.inviteIndex.get(inviteCode);
    if (!roomId) throw new RoomError(404, "邀请码无效");
    const room = this.rooms.get(roomId);
    if (!room) throw new RoomError(404, "房间不存在");
    let member = room.findMember(user.id);
    if (!member) {
      member = { userId: user.id, role: "editor", name: user.name, email: user.email };
      room.data.members.push(member);
      room.data.updatedAt = Date.now();
      this.persist(room);
    } else if (member.name !== user.name || member.email !== user.email) {
      member.name = user.name;
      member.email = user.email;
      this.persist(room);
    }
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
