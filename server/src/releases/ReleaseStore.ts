import fs from "node:fs";
import path from "node:path";
import { ensureDir, readJsonFile, writeJsonFileAtomic } from "../storage/jsonStore";

export interface ReleaseMeta {
  name: string;
  size: number;
  updatedAt: number;
  notes: string;
  available: boolean;
  removedAt?: number;
}

const SAFE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,159}$/;

function validateName(name: string): void {
  if (!SAFE_NAME_RE.test(name) || name.includes("..")) {
    throw new Error("文件名不合法");
  }
}

function normalizeNotes(notes: string): string {
  return notes.replace(/\r\n?/g, "\n").trim();
}

export class ReleaseStore {
  private readonly dir: string;
  private readonly archiveDir: string;
  private readonly metaPath: string;

  constructor(dataDir: string) {
    this.dir = path.join(dataDir, "releases");
    this.archiveDir = path.join(dataDir, "releases-archive");
    this.metaPath = path.join(dataDir, "releases.json");
    ensureDir(this.dir);
  }

  private filePath(name: string): string {
    validateName(name);
    return path.join(this.dir, name);
  }

  private archiveFilePath(name: string): string {
    validateName(name);
    return path.join(this.archiveDir, name);
  }

  private readMeta(): Map<string, ReleaseMeta> {
    let value: unknown;
    try {
      value = readJsonFile<unknown>(this.metaPath);
    } catch {
      value = null;
    }
    const result = new Map<string, ReleaseMeta>();
    if (!Array.isArray(value)) return result;
    for (const item of value) {
      if (!item || typeof item !== "object") continue;
      const record = item as Partial<ReleaseMeta>;
      if (typeof record.name !== "string" || !SAFE_NAME_RE.test(record.name) || record.name.includes("..")) continue;
      result.set(record.name, {
        name: record.name,
        size: typeof record.size === "number" ? record.size : 0,
        updatedAt: typeof record.updatedAt === "number" ? record.updatedAt : 0,
        notes: typeof record.notes === "string" ? record.notes : "",
        available: record.available !== false,
        ...(typeof record.removedAt === "number" ? { removedAt: record.removedAt } : {}),
      });
    }
    return result;
  }

  private writeMeta(meta: Map<string, ReleaseMeta>): void {
    writeJsonFileAtomic(this.metaPath, Array.from(meta.values()));
  }

  private readDirFiles(dir: string): Map<string, fs.Stats> {
    const result = new Map<string, fs.Stats>();
    if (!fs.existsSync(dir)) return result;
    for (const name of fs.readdirSync(dir)) {
      if (!SAFE_NAME_RE.test(name) || name.includes("..")) continue;
      try {
        const stat = fs.statSync(path.join(dir, name));
        if (stat.isFile()) result.set(name, stat);
      } catch {
        continue;
      }
    }
    return result;
  }

  list(): ReleaseMeta[] {
    const currentFiles = this.readDirFiles(this.dir);
    const archiveFiles = this.readDirFiles(this.archiveDir);
    const saved = this.readMeta();
    const names = new Set([...currentFiles.keys(), ...saved.keys(), ...archiveFiles.keys()]);
    const result: ReleaseMeta[] = [];
    for (const name of names) {
      const current = currentFiles.get(name);
      const archived = archiveFiles.get(name);
      const record = saved.get(name);
      if (current) {
        result.push({
          name,
          size: current.size,
          updatedAt: record?.updatedAt ?? current.mtimeMs,
          notes: record?.notes ?? "",
          available: true,
        });
      } else if (record) {
        result.push({
          name,
          size: record.size || archived?.size || 0,
          updatedAt: record.updatedAt || archived?.mtimeMs || 0,
          notes: record.notes,
          available: false,
          removedAt: record.removedAt ?? archived?.mtimeMs,
        });
      } else if (archived) {
        result.push({
          name,
          size: archived.size,
          updatedAt: archived.mtimeMs,
          notes: "",
          available: false,
          removedAt: archived.mtimeMs,
        });
      }
    }
    return result.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  save(name: string, data: Buffer, notes?: string): ReleaseMeta {
    const file = this.filePath(name);
    fs.writeFileSync(file, data);
    const meta = this.readMeta();
    const existing = meta.get(name);
    const release: ReleaseMeta = {
      name,
      size: data.length,
      updatedAt: Date.now(),
      notes: notes === undefined ? existing?.notes ?? "" : normalizeNotes(notes),
      available: true,
    };
    meta.set(name, release);
    this.writeMeta(meta);
    return release;
  }

  updateNotes(name: string, notes: string): ReleaseMeta | null {
    const record = this.list().find((item) => item.name === name);
    if (!record) return null;
    const meta = this.readMeta();
    const updated: ReleaseMeta = { ...record, notes: normalizeNotes(notes) };
    meta.set(name, updated);
    this.writeMeta(meta);
    return updated;
  }

  read(name: string): { data: Buffer; size: number } | null {
    let file: string;
    try {
      file = this.filePath(name);
    } catch {
      return null;
    }
    if (!fs.existsSync(file)) return null;
    const data = fs.readFileSync(file);
    return { data, size: data.length };
  }

  deleteBinary(name: string): ReleaseMeta | null {
    let file: string;
    try {
      file = this.filePath(name);
    } catch {
      return null;
    }
    if (!fs.existsSync(file)) return null;
    const stat = fs.statSync(file);
    fs.unlinkSync(file);
    const meta = this.readMeta();
    const existing = meta.get(name);
    const release: ReleaseMeta = {
      name,
      size: existing?.size || stat.size,
      updatedAt: existing?.updatedAt ?? stat.mtimeMs,
      notes: existing?.notes ?? "",
      available: false,
      removedAt: Date.now(),
    };
    meta.set(name, release);
    this.writeMeta(meta);
    return release;
  }

  deleteRecord(name: string): boolean {
    let removed = false;
    for (const file of [this.filePath(name), this.archiveFilePath(name)]) {
      if (fs.existsSync(file)) {
        fs.unlinkSync(file);
        removed = true;
      }
    }
    const meta = this.readMeta();
    if (meta.delete(name)) {
      removed = true;
      this.writeMeta(meta);
    }
    return removed;
  }
}
