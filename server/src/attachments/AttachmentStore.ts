import fs from "node:fs";
import path from "node:path";
import { ensureDir } from "../storage/jsonStore";

export interface AttachmentMeta {
  attachmentId: string;
  contentType: string;
  size: number;
}

const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export class AttachmentStore {
  private readonly rootDir: string;

  constructor(dataDir: string) {
    this.rootDir = path.join(dataDir, "attachments");
    ensureDir(this.rootDir);
  }

  private roomDir(roomId: string): string {
    if (!SAFE_ID_RE.test(roomId)) throw new Error("Invalid roomId");
    return path.join(this.rootDir, roomId);
  }

  private checkId(attachmentId: string): void {
    if (!SAFE_ID_RE.test(attachmentId)) throw new Error("Invalid attachmentId");
  }

  private dataPath(roomId: string, attachmentId: string): string {
    this.checkId(attachmentId);
    return path.join(this.roomDir(roomId), attachmentId);
  }

  private metaPath(roomId: string, attachmentId: string): string {
    this.checkId(attachmentId);
    return path.join(this.roomDir(roomId), attachmentId + ".meta.json");
  }

  save(roomId: string, attachmentId: string, data: Buffer, contentType: string): AttachmentMeta {
    const dir = this.roomDir(roomId);
    ensureDir(dir);
    fs.writeFileSync(this.dataPath(roomId, attachmentId), data);
    const meta: AttachmentMeta = { attachmentId, contentType, size: data.length };
    fs.writeFileSync(this.metaPath(roomId, attachmentId), JSON.stringify(meta), "utf8");
    return meta;
  }

  list(roomId: string): { attachmentId: string; contentType: string }[] {
    let dir: string;
    try {
      dir = this.roomDir(roomId);
    } catch {
      return [];
    }
    if (!fs.existsSync(dir)) return [];
    const result: { attachmentId: string; contentType: string }[] = [];
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith(".meta.json")) continue;
      try {
        const meta = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")) as AttachmentMeta;
        if (SAFE_ID_RE.test(meta.attachmentId) && typeof meta.contentType === "string") {
          result.push({ attachmentId: meta.attachmentId, contentType: meta.contentType });
        }
      } catch {
        continue;
      }
    }
    return result;
  }

  totalBytes(roomId: string): number {
    let dir: string;
    try {
      dir = this.roomDir(roomId);
    } catch {
      return 0;
    }
    if (!fs.existsSync(dir)) return 0;
    let total = 0;
    for (const file of fs.readdirSync(dir)) {
      if (file.endsWith(".meta.json")) continue;
      try {
        total += fs.statSync(path.join(dir, file)).size;
      } catch {
        continue;
      }
    }
    return total;
  }

  totalAllBytes(): number {
    let total = 0;
    for (const entry of fs.readdirSync(this.rootDir)) {
      total += this.totalBytes(entry);
    }
    return total;
  }

  deleteRoom(roomId: string): void {
    let dir: string;
    try {
      dir = this.roomDir(roomId);
    } catch {
      return;
    }
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  }

  read(roomId: string, attachmentId: string): { data: Buffer; contentType: string } | null {
    let dataFile: string;
    try {
      dataFile = this.dataPath(roomId, attachmentId);
    } catch {
      return null;
    }
    if (!fs.existsSync(dataFile)) return null;
    let contentType = "application/octet-stream";
    try {
      const meta = JSON.parse(fs.readFileSync(this.metaPath(roomId, attachmentId), "utf8")) as AttachmentMeta;
      if (typeof meta.contentType === "string" && meta.contentType) contentType = meta.contentType;
    } catch {
      contentType = "application/octet-stream";
    }
    return { data: fs.readFileSync(dataFile), contentType };
  }
}
