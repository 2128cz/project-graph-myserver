import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { AuthUser } from "../auth/session";
import { logger } from "../logger";
import { ensureDir, readJsonFile, writeJsonFileAtomic } from "../storage/jsonStore";
import { ElementLockManager, type LockDenied } from "./ElementLockManager";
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
import {
  applyRedoOperation,
  applyUndoOperation,
  diffOperationChanges,
  findEditableStack,
  getUndoStateFor,
  type OperationRecord,
  type SkippedOperationChange,
  type UndoState,
} from "./operationStack";
import {
  diffStageMap,
  findDanglingStageRefs,
  isStageMapDoc,
  isValidDelta,
  normalizeStageMapDoc,
  patchStageMap,
  type StageMapDoc,
} from "./stageMap";
import {
  changedStagePaths,
  deepEqual,
  mergeStageMaps,
  objectIdsFromPaths,
  setPathValue,
  type MergeConflict,
  type MergeReason,
  type MergeWinner,
} from "./stageMerge";

function normalizeMetaPath(path: string): string {
  return path.startsWith("objects/") ? path.slice("objects/".length) : path;
}

const MAX_STAGE_DEPTH = 64;
const MAX_STAGE_NODES = 200_000;

function isStageMapWithinLimits(doc: StageMapDoc): boolean {
  if (doc.order.length > MAX_STAGE_NODES) return false;
  let nodes = 0;
  const visit = (value: unknown, depth: number): boolean => {
    if (depth > MAX_STAGE_DEPTH) return false;
    if (++nodes > MAX_STAGE_NODES) return false;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (!visit(item, depth + 1)) return false;
      }
    } else if (value && typeof value === "object") {
      for (const child of Object.values(value as Record<string, unknown>)) {
        if (!visit(child, depth + 1)) return false;
      }
    }
    return true;
  };
  for (const object of Object.values(doc.objects)) {
    if (!visit(object, 0)) return false;
  }
  return true;
}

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
  updated: boolean;
}

export interface OrphanRoomClaim {
  room: Room;
  member: CollabMember;
  oldOwnerId: string;
}

export type OpResult =
  | { ok: true; version: number }
  | {
      ok: false;
      kind: "conflict" | "rejected" | "locked";
      reason: string;
      serverVersion: number;
      snapshot?: { stage: StageMapDoc; tags: string[]; references: ProjectReferences };
      locks?: LockDenied[];
    };

export interface ReconcileInput {
  baseVersion: number;
  base: StageMapDoc;
  local: StageMapDoc;
  opId?: string;
  sessionId?: string | null;
  baseTags?: string[];
  localTags?: string[];
  baseReferences?: ProjectReferences;
  localReferences?: ProjectReferences;
}

export interface ReconcileResult {
  ok: true;
  version: number;
  stage: StageMapDoc;
  tags: string[];
  references: ProjectReferences;
  conflicts: MergeConflict[];
  appliedLocalPaths: string[];
  delta?: unknown;
  changed: boolean;
}

export interface ConflictDecision {
  key: string;
  entityId?: string | null;
  path?: string;
  choice: "local" | "server";
  value?: unknown;
  delete?: boolean;
}

export interface ResolveConflictsInput {
  expectedVersion: number;
  decisions: ConflictDecision[];
  sessionId?: string | null;
  opId?: string;
}

export type ResolveConflictsResult =
  | { ok: true; version: number; stage: StageMapDoc; tags: string[]; references: ProjectReferences; delta?: unknown; changed: boolean }
  | { ok: false; reason: "stale"; version: number; stage: StageMapDoc; tags: string[]; references: ProjectReferences }
  | { ok: false; reason: "locked"; message: string; locks: LockDenied[] };

export type UndoRoomResult =
  | {
      ok: true;
      action: "undo" | "redo";
      version: number;
      delta?: unknown;
      skipped: SkippedOperationChange[];
      cascaded: string[];
      targetOpId: string;
    }
  | {
      ok: false;
      reason: string;
      version: number;
      skipped?: SkippedOperationChange[];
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

function diffStageMapSafe(left: StageMapDoc, right: StageMapDoc): unknown {
  return diffStageMap(left, right);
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
  readonly locks = new ElementLockManager();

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
      const normalizedStage = normalizeStageMapDoc(raw.stage);
      const stageRepaired = !deepEqual(raw.stage, normalizedStage);
      raw.stage = normalizedStage;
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
      if (stageRepaired || raw.roomCode !== data.roomCode || raw.title !== data.title) {
        this.persist(room);
      }
    }
  }

  private persist(room: Room): void {
    writeJsonFileAtomic(path.join(this.roomsDir, room.roomId + ".json"), room.data);
  }

  private recordFieldMeta(room: Room, paths: Iterable<string>, userId: string, opId?: string): void {
    if (!room.data.fieldMeta) room.data.fieldMeta = {};
    const now = Date.now();
    for (const path of paths) {
      room.data.fieldMeta[normalizeMetaPath(path)] = {
        version: room.data.version,
        userId,
        updatedAt: now,
        ...(opId ? { opId } : {}),
      };
    }
  }

  private isOwnerUser(room: Room, userId: string): boolean {
    return room.data.ownerId === userId || room.findMember(userId)?.role === "owner";
  }

  private recordEditOperation(
    room: Room,
    userId: string,
    opId: string | undefined,
    before: StageMapDoc,
    after: StageMapDoc,
  ): void {
    const log = room.data.operationLog ?? (room.data.operationLog = []);
    const withoutUndoneTail = log.filter(
      (op) => !(op.action === "edit" && op.actorId === userId && op.state === "undone"),
    );
    const diff = diffOperationChanges(before, after);
    if (diff.changes.length === 0 && !diff.orderBefore) {
      room.data.operationLog = withoutUndoneTail;
      return;
    }
    const record: OperationRecord = {
      seq: room.data.version,
      opId: opId || crypto.randomUUID(),
      actorId: userId,
      timestamp: Date.now(),
      action: "edit",
      changes: diff.changes,
      ...(diff.orderBefore ? { orderBefore: diff.orderBefore, orderAfter: diff.orderAfter } : {}),
      state: "active",
    };
    withoutUndoneTail.push(record);
    while (withoutUndoneTail.length > 1000) {
      withoutUndoneTail.shift();
    }
    room.data.operationLog = withoutUndoneTail;
  }

  getUndoState(roomId: string, userId: string): UndoState {
    const room = this.rooms.get(roomId);
    if (!room) {
      return { canUndo: false, canRedo: false, undoCount: 0, redoCount: 0 };
    }
    return getUndoStateFor(room.data.operationLog ?? [], userId);
  }

  undoRoom(roomId: string, userId: string, targetOpId?: string): UndoRoomResult {
    return this.executeStackAction(roomId, userId, "undo", targetOpId);
  }

  redoRoom(roomId: string, userId: string, targetOpId?: string): UndoRoomResult {
    return this.executeStackAction(roomId, userId, "redo", targetOpId);
  }

  private executeStackAction(
    roomId: string,
    userId: string,
    action: "undo" | "redo",
    targetOpId?: string,
  ): UndoRoomResult {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, reason: "房间不存在", version: 0 };
    const member = room.findMember(userId);
    if (!member) return { ok: false, reason: "你不是该房间成员", version: room.version };
    if (!canEditRole(member.role)) {
      return { ok: false, reason: "当前为只读权限，无法编辑", version: room.version };
    }
    const log = room.data.operationLog ?? [];
    const stack = findEditableStack(log, userId);
    const state = getUndoStateFor(log, userId);
    let target: OperationRecord | undefined;
    if (action === "undo") {
      if (!state.canUndo) return { ok: false, reason: "没有可撤销的操作", version: room.version };
      const top = stack.filter((op) => (op.state ?? "active") === "active").at(-1);
      target = targetOpId ? stack.find((op) => op.opId === targetOpId) : top;
      if (!target || target.actorId !== userId) {
        return { ok: false, reason: "只能撤销自己的操作", version: room.version };
      }
      if ((target.state ?? "active") !== "active") {
        return { ok: false, reason: "该操作已撤销", version: room.version };
      }
      if (top && target.opId !== top.opId) {
        return { ok: false, reason: "请先撤销最近的自身操作", version: room.version };
      }
    } else {
      if (!state.canRedo) return { ok: false, reason: "没有可重做的操作", version: room.version };
      const undone = stack
        .filter((op) => op.state === "undone")
        .sort((a, b) => (b.undoneSeq ?? b.seq) - (a.undoneSeq ?? a.seq));
      const top = undone[0];
      target = targetOpId ? stack.find((op) => op.opId === targetOpId) : top;
      if (!target || target.actorId !== userId) {
        return { ok: false, reason: "只能重做自己的操作", version: room.version };
      }
      if (target.state !== "undone" || !target.undoRecord) {
        return { ok: false, reason: "该操作不在重做栈中", version: room.version };
      }
      if (top && target.opId !== top.opId) {
        return { ok: false, reason: "请先重做最近撤销的自身操作", version: room.version };
      }
    }

    const beforeStage = room.data.stage;
    let nextStage: StageMapDoc;
    let skipped: SkippedOperationChange[] = [];
    let cascaded: string[] = [];
    let undoRecord: ReturnType<typeof applyUndoOperation>["undoRecord"] | undefined;
    if (action === "undo") {
      const applied = applyUndoOperation(beforeStage, target);
      if (applied.undoRecord.changes.length === 0) {
        return {
          ok: false,
          reason:
            applied.undoRecord.skipped.length > 0
              ? "操作涉及的内容已被他人修改，无法撤销"
              : "该操作无需撤销",
          version: room.version,
          skipped: applied.undoRecord.skipped,
        };
      }
      nextStage = applied.stage;
      skipped = applied.undoRecord.skipped;
      cascaded = applied.undoRecord.cascaded;
      undoRecord = applied.undoRecord;
    } else {
      const applied = applyRedoOperation(beforeStage, target.undoRecord!);
      if (applied.changes.length === 0) {
        return {
          ok: false,
          reason:
            applied.skipped.length > 0 ? "操作涉及的内容已被他人修改，无法重做" : "该操作无需重做",
          version: room.version,
          skipped: applied.skipped,
        };
      }
      nextStage = applied.stage;
      skipped = applied.skipped;
    }
    const dangling = findDanglingStageRefs(nextStage);
    if (dangling.length > 0) {
      return { ok: false, reason: `结果包含无效的对象引用：${dangling[0].uuid}`, version: room.version, skipped };
    }
    if (action === "undo") {
      target.state = "undone";
      target.undoneSeq = room.data.version + 1;
      target.undoRecord = undoRecord!;
    } else {
      target.state = "active";
      delete target.undoneSeq;
      delete target.undoRecord;
    }
    const changedPaths = changedStagePaths(beforeStage, nextStage);
    const deletedIds = Object.keys(beforeStage.objects).filter((id) => !(id in nextStage.objects));
    if (deletedIds.length > 0) this.locks.removeObjects(room.roomId, deletedIds);
    room.data.stage = nextStage;
    room.data.version += 1;
    room.data.updatedAt = Date.now();
    const eventOpId = crypto.randomUUID();
    const event: OperationRecord = {
      seq: room.data.version,
      opId: eventOpId,
      actorId: userId,
      timestamp: Date.now(),
      action,
      targetOpId: target.opId,
      changes: [],
      skipped,
      cascaded,
    };
    const nextLog = room.data.operationLog ?? [];
    nextLog.push(event);
    while (nextLog.length > 1000) nextLog.shift();
    room.data.operationLog = nextLog;
    this.recordFieldMeta(room, changedPaths, userId, eventOpId);
    this.persist(room);
    return {
      ok: true,
      action,
      version: room.version,
      delta: diffStageMapSafe(beforeStage, nextStage),
      skipped,
      cascaded,
      targetOpId: target.opId,
    };
  }

  private resolvePriority(
    room: Room,
    incomingUserId: string,
    incomingChangedCount: number,
    existingMeta: { userId: string } | undefined,
    serverChangedCount: number,
  ): { winner: MergeWinner; reason: MergeReason } {
    const incomingIsOwner = this.isOwnerUser(room, incomingUserId);
    const existingIsOwner = existingMeta ? this.isOwnerUser(room, existingMeta.userId) : false;
    if (incomingIsOwner && !existingIsOwner) return { winner: "local", reason: "owner" };
    if (!incomingIsOwner && existingIsOwner) return { winner: "server", reason: "owner" };
    if (existingMeta) return { winner: "server", reason: "first-come" };
    return incomingChangedCount < serverChangedCount
      ? { winner: "local", reason: "minimal" }
      : { winner: "server", reason: "minimal" };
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
    const normalizedStage = normalizeStageMapDoc(input.stage);
    const dangling = findDanglingStageRefs(normalizedStage);
    if (dangling.length > 0) {
      throw new RoomError(400, `stage 包含无效的对象引用：${dangling[0].uuid}`);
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
      stage: normalizedStage,
      operationLog: [],
      fieldMeta: {},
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

  claimOrphanedRoomsForUser(
    user: AuthUser,
    userStore: { getUser(userId: string): unknown | null },
  ): OrphanRoomClaim[] {
    const claimed: OrphanRoomClaim[] = [];
    const email = user.email.trim().toLowerCase();
    if (!email) return claimed;
    for (const room of this.rooms.values()) {
      if (userStore.getUser(room.data.ownerId)) continue;
      const ownerMember =
        room.data.members.find((member) => member.userId === room.data.ownerId) ??
        room.data.members.find((member) => member.role === "owner");
      if (!ownerMember || ownerMember.email.trim().toLowerCase() !== email) continue;
      const oldOwnerId = room.data.ownerId;
      const existingCurrent = room.data.members.find((member) => member.userId === user.id);
      let member: CollabMember;
      if (existingCurrent) {
        if (existingCurrent !== ownerMember) {
          room.data.members = room.data.members.filter((item) => item !== ownerMember);
        }
        existingCurrent.role = "owner";
        existingCurrent.name = user.name;
        existingCurrent.email = user.email;
        member = existingCurrent;
      } else {
        ownerMember.userId = user.id;
        ownerMember.role = "owner";
        ownerMember.name = user.name;
        ownerMember.email = user.email;
        member = ownerMember;
      }
      room.data.ownerId = user.id;
      room.data.updatedAt = Date.now();
      this.persist(room);
      logger.info("room", "自动认领无主房间", {
        roomId: room.roomId,
        roomCode: room.data.roomCode,
        oldOwnerId,
        newOwnerId: user.id,
        email: user.email,
      });
      claimed.push({ room, member: { ...member }, oldOwnerId });
    }
    return claimed;
  }

  transferOwner(roomId: string, target: { id: string; name: string; email: string }): Room {
    const room = this.rooms.get(roomId);
    if (!room) throw new RoomError(404, "房间不存在");
    const oldOwnerId = room.data.ownerId;
    if (oldOwnerId === target.id) return room;
    for (const member of room.data.members) {
      if (member.userId === oldOwnerId && member.role === "owner") member.role = "editor";
    }
    const targetMember = room.data.members.find((member) => member.userId === target.id);
    if (targetMember) {
      targetMember.role = "owner";
      targetMember.name = target.name;
      targetMember.email = target.email;
    } else {
      room.data.members = room.data.members.filter((member) => member.role !== "owner");
      room.data.members.push({ userId: target.id, role: "owner", name: target.name, email: target.email });
    }
    room.data.ownerId = target.id;
    room.data.updatedAt = Date.now();
    this.persist(room);
    logger.info("room", "转移房间房主", { roomId, oldOwnerId, newOwnerId: target.id });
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
      let updated = false;
      if (member.name !== user.name || member.email !== user.email) {
        member.name = user.name;
        member.email = user.email;
        room.data.updatedAt = Date.now();
        this.persist(room);
        updated = true;
      }
      return { room, member, created: false, updated };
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
    return { room, member, created: true, updated: false };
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
    this.locks.clearRoom(roomId);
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

  applyOp(roomId: string, userId: string, baseVersion: number, delta: unknown, sessionId?: string | null, opId?: string): OpResult {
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
      nextStage = normalizeStageMapDoc(patchStageMap(room.data.stage, delta));
    } catch {
      return { ok: false, kind: "rejected", reason: "无效的编辑操作", serverVersion: room.version };
    }
    const dangling = findDanglingStageRefs(nextStage);
    if (dangling.length > 0) {
      return {
        ok: false,
        kind: "rejected",
        reason: `编辑结果包含无效的对象引用：${dangling[0].uuid}`,
        serverVersion: room.version,
      };
    }
    const changedPaths = changedStagePaths(room.data.stage, nextStage);
    const objectIds = objectIdsFromPaths(changedPaths);
    const denied = this.locks.checkLocked(room.roomId, sessionId, objectIds);
    if (denied.length > 0) {
      const holder = denied[0].holder;
      return {
        ok: false,
        kind: "locked",
        reason: `元素正被 ${holder.name || holder.userId} 编辑`,
        serverVersion: room.version,
        locks: denied,
      };
    }
    const previousStage = room.data.stage;
    const deletedIds = Object.keys(previousStage.objects).filter((id) => !(id in nextStage.objects));
    if (deletedIds.length > 0) this.locks.removeObjects(room.roomId, deletedIds);
    room.data.stage = nextStage;
    room.data.version += 1;
    room.data.updatedAt = Date.now();
    this.recordEditOperation(room, userId, opId, previousStage, nextStage);
    this.recordFieldMeta(room, changedPaths, userId, opId);
    this.persist(room);
    return { ok: true, version: room.version };
  }

  reconcileRoom(roomId: string, userId: string, input: ReconcileInput): ReconcileResult {
    const room = this.rooms.get(roomId);
    if (!room) throw new RoomError(404, "房间不存在");
    const member = this.requireMember(room, userId);
    if (!canEditRole(member.role)) throw new RoomError(403, "当前为只读权限，无法编辑");
    if (!isStageMapDoc(input.base) || !isStageMapDoc(input.local)) {
      throw new RoomError(400, "stage 格式不正确");
    }
    if (!isStageMapWithinLimits(input.base) || !isStageMapWithinLimits(input.local)) {
      throw new RoomError(400, "stage 数据过大或过深");
    }
    if (input.baseVersion < 0 || input.baseVersion > room.version) {
      throw new RoomError(400, "baseVersion 不正确");
    }
    const baseStage = normalizeStageMapDoc(input.base);
    const localStage = normalizeStageMapDoc(input.local);
    const serverStage = room.data.stage;
    for (const [label, stage] of [
      ["base", baseStage],
      ["local", localStage],
    ] as const) {
      const dangling = findDanglingStageRefs(stage);
      if (dangling.length > 0) {
        throw new RoomError(400, `${label} stage 包含无效的对象引用：${dangling[0].uuid}`);
      }
    }
    const localChangedPaths = changedStagePaths(baseStage, localStage);
    const serverChangedPaths = changedStagePaths(baseStage, serverStage);
    const localTagsChanged = Boolean(
      input.baseTags && input.localTags && !deepEqual(input.baseTags, input.localTags),
    );
    const localRefsChanged = Boolean(
      input.baseReferences && input.localReferences && !deepEqual(input.baseReferences, input.localReferences),
    );
    const localChangedCount = localChangedPaths.length + (localTagsChanged ? 1 : 0) + (localRefsChanged ? 1 : 0);
    const serverChangedCount =
      serverChangedPaths.length +
      (input.baseTags && !deepEqual(input.baseTags, room.data.tags) ? 1 : 0) +
      (input.baseReferences && !deepEqual(input.baseReferences, room.data.references) ? 1 : 0);
    const localChangedObjects = objectIdsFromPaths(localChangedPaths);
    const denied = this.locks.checkLocked(roomId, input.sessionId, localChangedObjects);
    const blockedObjectIds = new Set(denied.map((item) => item.objectId));
    const merge = mergeStageMaps(baseStage, localStage, serverStage, { blockedObjectIds });

    const conflicts: MergeConflict[] = [];
    const merged = merge.merged;
    for (const conflict of merge.conflicts) {
      const existingMeta = room.data.fieldMeta?.[normalizeMetaPath(conflict.key)];
      const priority = this.resolvePriority(room, userId, localChangedCount, existingMeta, serverChangedCount);
      if (conflict.kind === "locked") {
        conflict.winner = "server";
        conflict.reason = "locked";
        conflicts.push(conflict);
        continue;
      }
      if (priority.winner === "local") {
        this.applyLocalConflictValue(merged, room, conflict);
        continue;
      }
      conflict.winner = priority.winner;
      conflict.reason = priority.reason;
      conflicts.push(conflict);
    }

    let nextTags = [...room.data.tags];
    let nextReferences = structuredClone(room.data.references);
    if (input.localTags && input.localTags !== undefined) {
      const baseTags = input.baseTags ?? room.data.tags;
      if (!deepEqual(baseTags, input.localTags) && !deepEqual(room.data.tags, input.localTags)) {
        if (deepEqual(room.data.tags, baseTags)) nextTags = [...input.localTags];
        else {
          const priority = this.resolvePriority(
            room,
            userId,
            localChangedCount,
            room.data.fieldMeta?.["tags"],
            serverChangedCount,
          );
          if (priority.winner === "local") nextTags = [...input.localTags];
          else {
            conflicts.push({
              key: "tags",
              entityId: null,
              entityType: "tags",
              path: "tags",
              kind: "modified",
              baseValue: baseTags,
              localValue: input.localTags,
              serverValue: room.data.tags,
              winner: priority.winner,
              reason: priority.reason,
            });
          }
        }
      }
    }
    if (input.localReferences) {
      const baseRefs = input.baseReferences ?? room.data.references;
      if (!deepEqual(baseRefs, input.localReferences) && !deepEqual(room.data.references, input.localReferences)) {
        if (deepEqual(room.data.references, baseRefs)) nextReferences = structuredClone(input.localReferences);
        else {
          const priority = this.resolvePriority(
            room,
            userId,
            localChangedCount,
            room.data.fieldMeta?.["references"],
            serverChangedCount,
          );
          if (priority.winner === "local") nextReferences = structuredClone(input.localReferences);
          else {
            conflicts.push({
              key: "references",
              entityId: null,
              entityType: "references",
              path: "references",
              kind: "modified",
              baseValue: baseRefs,
              localValue: input.localReferences,
              serverValue: room.data.references,
              winner: priority.winner,
              reason: priority.reason,
            });
          }
        }
      }
    }

    const normalizedMerged = normalizeStageMapDoc(merged);
    const danglingMerged = findDanglingStageRefs(normalizedMerged);
    if (danglingMerged.length > 0) {
      throw new RoomError(400, `合并结果包含无效的对象引用：${danglingMerged[0].uuid}`);
    }
    merged.objects = normalizedMerged.objects;
    merged.order = normalizedMerged.order;
    const changedPaths = changedStagePaths(serverStage, merged);
    const tagsChanged = !deepEqual(room.data.tags, nextTags);
    const refsChanged = !deepEqual(room.data.references, nextReferences);
    const changed = changedPaths.length > 0 || tagsChanged || refsChanged;
    let delta: unknown;
    if (changed) {
      delta = diffStageMapSafe(serverStage, merged);
      const deletedIds = Object.keys(serverStage.objects).filter((id) => !(id in merged.objects));
      if (deletedIds.length > 0) this.locks.removeObjects(roomId, deletedIds);
      room.data.stage = merged;
      room.data.tags = nextTags;
      room.data.references = nextReferences;
      room.data.version += 1;
      room.data.updatedAt = Date.now();
      if (changedPaths.length > 0) {
        this.recordEditOperation(room, userId, input.opId, serverStage, merged);
      }
      const metaPaths = [...changedPaths];
      if (tagsChanged) metaPaths.push("tags");
      if (refsChanged) metaPaths.push("references");
      this.recordFieldMeta(room, metaPaths, userId, input.opId);
      this.persist(room);
    }
    return {
      ok: true,
      version: room.version,
      stage: structuredClone(room.data.stage),
      tags: [...room.data.tags],
      references: structuredClone(room.data.references),
      conflicts,
      appliedLocalPaths: merge.appliedLocalPaths,
      delta,
      changed,
    };
  }

  resolveConflicts(roomId: string, userId: string, input: ResolveConflictsInput): ResolveConflictsResult {
    const room = this.rooms.get(roomId);
    if (!room) throw new RoomError(404, "房间不存在");
    const member = this.requireMember(room, userId);
    if (!canEditRole(member.role)) throw new RoomError(403, "当前为只读权限，无法编辑");
    if (input.expectedVersion !== room.version) {
      return {
        ok: false,
        reason: "stale",
        version: room.version,
        stage: structuredClone(room.data.stage),
        tags: [...room.data.tags],
        references: structuredClone(room.data.references),
      };
    }
    const nextStage = structuredClone(room.data.stage);
    let nextTags = [...room.data.tags];
    let nextReferences = structuredClone(room.data.references);
    const changedObjectIds = new Set<string>();
    for (const decision of input.decisions) {
      if (decision.choice !== "local") continue;
      const path = decision.path ?? decision.key;
      if (path === "tags" && Array.isArray(decision.value)) {
        nextTags = decision.value.filter((item): item is string => typeof item === "string");
        continue;
      }
      if (path === "references" && decision.value && typeof decision.value === "object") {
        nextReferences = structuredClone(decision.value) as ProjectReferences;
        continue;
      }
      if (path === "order" && Array.isArray(decision.value)) {
        setPathValue(nextStage, "order", decision.value);
        continue;
      }
      const first = path.split("/")[0];
      if (first) changedObjectIds.add(first);
      const docPath = path.startsWith("objects/") ? path : `objects/${path}`;
      setPathValue(nextStage, docPath, decision.value, decision.delete === true);
    }
    const denied = this.locks.checkLocked(roomId, input.sessionId, changedObjectIds);
    if (denied.length > 0) {
      const holder = denied[0].holder;
      return { ok: false, reason: "locked", message: `元素正被 ${holder.name || holder.userId} 编辑`, locks: denied };
    }
    const normalizedNextStage = normalizeStageMapDoc(nextStage);
    const danglingNext = findDanglingStageRefs(normalizedNextStage);
    if (danglingNext.length > 0) {
      throw new RoomError(400, `冲突处理结果包含无效的对象引用：${danglingNext[0].uuid}`);
    }
    nextStage.objects = normalizedNextStage.objects;
    nextStage.order = normalizedNextStage.order;
    const changedPaths = changedStagePaths(room.data.stage, nextStage);
    const tagsChanged = !deepEqual(room.data.tags, nextTags);
    const refsChanged = !deepEqual(room.data.references, nextReferences);
    const changed = changedPaths.length > 0 || tagsChanged || refsChanged;
    let delta: unknown;
    if (changed) {
      const previousStage = room.data.stage;
      delta = diffStageMapSafe(previousStage, nextStage);
      const deletedIds = Object.keys(previousStage.objects).filter((id) => !(id in nextStage.objects));
      if (deletedIds.length > 0) this.locks.removeObjects(roomId, deletedIds);
      room.data.stage = nextStage;
      room.data.tags = nextTags;
      room.data.references = nextReferences;
      room.data.version += 1;
      room.data.updatedAt = Date.now();
      if (changedPaths.length > 0) {
        this.recordEditOperation(room, userId, input.opId, previousStage, nextStage);
      }
      const metaPaths = [...changedPaths];
      if (tagsChanged) metaPaths.push("tags");
      if (refsChanged) metaPaths.push("references");
      this.recordFieldMeta(room, metaPaths, userId, input.opId);
      this.persist(room);
    }
    return {
      ok: true,
      version: room.version,
      stage: structuredClone(room.data.stage),
      tags: [...room.data.tags],
      references: structuredClone(room.data.references),
      delta,
      changed,
    };
  }

  private applyLocalConflictValue(merged: StageMapDoc, room: Room, conflict: MergeConflict): void {
    if (conflict.path === "order" && Array.isArray(conflict.localValue)) {
      merged.order = conflict.localValue.filter((item): item is string => typeof item === "string");
      return;
    }
    if (conflict.key === "tags" && Array.isArray(conflict.localValue)) {
      room.data.tags = [...conflict.localValue] as string[];
      return;
    }
    if (conflict.key === "references" && conflict.localValue) {
      room.data.references = structuredClone(conflict.localValue) as ProjectReferences;
      return;
    }
    const docPath = conflict.path.startsWith("objects/") ? conflict.path : `objects/${conflict.path}`;
    if (conflict.kind === "server-deleted" && conflict.localValue !== undefined) {
      setPathValue(merged, docPath, conflict.localValue);
      return;
    }
    if (conflict.localValue === undefined || conflict.kind === "local-deleted") {
      const parts = docPath.split("/");
      if (parts.length === 2) delete merged.objects[parts[1]];
      else setPathValue(merged, docPath, undefined, true);
      return;
    }
    setPathValue(merged, docPath, conflict.localValue);
  }
}
