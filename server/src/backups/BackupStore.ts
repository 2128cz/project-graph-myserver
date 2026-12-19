import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ProjectReferences, Room } from "../rooms/Room";
import type { StageMapDoc } from "../rooms/stageMap";
import { ensureDir } from "../storage/jsonStore";

export interface RoomBackupMeta {
  backupId: string;
  roomId: string;
  roomCode: string;
  title: string;
  version: number;
  createdAt: number;
  createdBy: string;
  createdByName: string;
  size: number;
}

export interface RoomBackupRecord extends RoomBackupMeta {
  stage: StageMapDoc;
  tags: string[];
  references: ProjectReferences;
  description: string;
}

const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_BACKUPS_PER_ROOM = 20;

function toMeta(record: RoomBackupRecord): RoomBackupMeta {
  return {
    backupId: record.backupId,
    roomId: record.roomId,
    roomCode: record.roomCode,
    title: record.title,
    version: record.version,
    createdAt: record.createdAt,
    createdBy: record.createdBy,
    createdByName: record.createdByName,
    size: record.size,
  };
}

export class BackupStore {
  private readonly rootDir: string;

  constructor(dataDir: string) {
    this.rootDir = path.join(dataDir, "backups");
    ensureDir(this.rootDir);
  }

  private roomDir(roomId: string): string | null {
    if (!SAFE_ID_RE.test(roomId)) return null;
    return path.join(this.rootDir, roomId);
  }

  private backupPath(roomId: string, backupId: string): string | null {
    if (!SAFE_ID_RE.test(backupId)) return null;
    const dir = this.roomDir(roomId);
    return dir ? path.join(dir, backupId + ".json") : null;
  }

  private readRecord(filePath: string): RoomBackupRecord | null {
    try {
      return JSON.parse(fs.readFileSync(filePath, "utf8")) as RoomBackupRecord;
    } catch {
      return null;
    }
  }

  createBackup(room: Room, actor: { id: string; name: string }): RoomBackupMeta {
    const dir = this.roomDir(room.roomId);
    if (!dir) throw new Error("Invalid roomId");
    ensureDir(dir);
    const createdAt = Date.now();
    const backupId = `${createdAt}-${crypto.randomBytes(3).toString("hex")}`;
    const record: RoomBackupRecord = {
      backupId,
      roomId: room.roomId,
      roomCode: room.data.roomCode,
      title: room.data.title,
      version: room.data.version,
      createdAt,
      createdBy: actor.id,
      createdByName: actor.name,
      size: 0,
      stage: structuredClone(room.data.stage),
      tags: [...room.data.tags],
      references: structuredClone(room.data.references),
      description: room.data.description,
    };
    let serialized = JSON.stringify(record);
    record.size = Buffer.byteLength(serialized, "utf8");
    serialized = JSON.stringify(record);
    const filePath = this.backupPath(room.roomId, backupId)!;
    fs.writeFileSync(filePath, serialized, "utf8");
    this.prune(room.roomId);
    return toMeta(record);
  }

  private prune(roomId: string): void {
    const backups = this.list(roomId);
    for (const backup of backups.slice(MAX_BACKUPS_PER_ROOM)) {
      this.delete(roomId, backup.backupId);
    }
  }

  list(roomId: string): RoomBackupMeta[] {
    const dir = this.roomDir(roomId);
    if (!dir || !fs.existsSync(dir)) return [];
    const result: RoomBackupMeta[] = [];
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith(".json")) continue;
      const record = this.readRecord(path.join(dir, file));
      if (!record || typeof record.backupId !== "string") continue;
      result.push(toMeta(record));
    }
    return result.sort((a, b) => b.createdAt - a.createdAt);
  }

  summary(roomId: string): { count: number; latestAt: number | null } {
    const backups = this.list(roomId);
    return { count: backups.length, latestAt: backups[0]?.createdAt ?? null };
  }

  read(roomId: string, backupId: string): RoomBackupRecord | null {
    const filePath = this.backupPath(roomId, backupId);
    if (!filePath || !fs.existsSync(filePath)) return null;
    return this.readRecord(filePath);
  }

  readRaw(roomId: string, backupId: string): { data: Buffer; meta: RoomBackupMeta } | null {
    const filePath = this.backupPath(roomId, backupId);
    if (!filePath || !fs.existsSync(filePath)) return null;
    const record = this.readRecord(filePath);
    if (!record) return null;
    return { data: fs.readFileSync(filePath), meta: toMeta(record) };
  }

  delete(roomId: string, backupId: string): boolean {
    const filePath = this.backupPath(roomId, backupId);
    if (!filePath || !fs.existsSync(filePath)) return false;
    fs.unlinkSync(filePath);
    return true;
  }

  deleteRoom(roomId: string): void {
    const dir = this.roomDir(roomId);
    if (dir && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  }
}
