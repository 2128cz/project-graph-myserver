import fs from "node:fs";
import path from "node:path";
import { ensureDir, readJsonFile, writeJsonFileAtomic } from "../storage/jsonStore";

export interface ReleaseMeta {
  name: string;
  size: number;
  updatedAt: number;
  notes: string;
  version?: string;
  available: boolean;
  removedAt?: number;
}

export interface ReleaseSaveOptions {
  notes?: string;
  version?: string;
}

export interface ReleaseMetaPatch {
  notes?: string;
  version?: string | null;
}

const SAFE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,159}$/;
const RELEASE_VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z._+-]{0,63}$/;
const FILENAME_VERSION_RE = /(?:^|[_\-\s])v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?)(?=[_\-\s.]|$)/i;

function validateName(name: string): void {
  if (!SAFE_NAME_RE.test(name) || name.includes("..")) {
    throw new Error("文件名不合法");
  }
}

function normalizeNotes(notes: string): string {
  return notes.replace(/\r\n?/g, "\n").trim();
}

export function normalizeReleaseVersion(value: string): string | null {
  const normalized = value.trim().replace(/^[vV]/, "");
  if (!normalized || !RELEASE_VERSION_RE.test(normalized)) return null;
  return normalized;
}

export function parseVersionFromFilename(name: string): string | null {
  const match = FILENAME_VERSION_RE.exec(name);
  if (!match) return null;
  return normalizeReleaseVersion(match[1]);
}

export function resolveReleaseVersion(release: Pick<ReleaseMeta, "name" | "version">): string | null {
  if (typeof release.version === "string") {
    const normalized = normalizeReleaseVersion(release.version);
    if (normalized) return normalized;
  }
  return parseVersionFromFilename(release.name);
}

function withResolvedVersion(release: ReleaseMeta): ReleaseMeta {
  const version = resolveReleaseVersion(release);
  if (version) return { ...release, version };
  if (!("version" in release)) return release;
  const copy = { ...release };
  delete copy.version;
  return copy;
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
      const version = typeof record.version === "string" ? normalizeReleaseVersion(record.version) : null;
      result.set(record.name, {
        name: record.name,
        size: typeof record.size === "number" ? record.size : 0,
        updatedAt: typeof record.updatedAt === "number" ? record.updatedAt : 0,
        notes: typeof record.notes === "string" ? record.notes : "",
        ...(version ? { version } : {}),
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
          ...(record?.version ? { version: record.version } : {}),
          available: true,
        });
      } else if (record) {
        result.push({
          name,
          size: record.size || archived?.size || 0,
          updatedAt: record.updatedAt || archived?.mtimeMs || 0,
          notes: record.notes,
          ...(record.version ? { version: record.version } : {}),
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
    return result.map(withResolvedVersion).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  save(name: string, data: Buffer, options?: string | ReleaseSaveOptions): ReleaseMeta {
    const opts: ReleaseSaveOptions = typeof options === "string" ? { notes: options } : options ?? {};
    const file = this.filePath(name);
    fs.writeFileSync(file, data);
    const meta = this.readMeta();
    const existing = meta.get(name);
    let version = existing?.version;
    if (opts.version !== undefined) {
      const trimmed = opts.version.trim();
      if (trimmed) {
        const normalized = normalizeReleaseVersion(trimmed);
        if (!normalized) throw new Error("版本号格式不正确");
        version = normalized;
      }
    }
    const release: ReleaseMeta = {
      name,
      size: data.length,
      updatedAt: Date.now(),
      notes: opts.notes === undefined ? existing?.notes ?? "" : normalizeNotes(opts.notes),
      ...(version ? { version } : {}),
      available: true,
    };
    meta.set(name, release);
    this.writeMeta(meta);
    return withResolvedVersion(release);
  }

  updateNotes(name: string, notes: string): ReleaseMeta | null {
    return this.updateMeta(name, { notes });
  }

  updateMeta(name: string, patch: ReleaseMetaPatch): ReleaseMeta | null {
    const record = this.list().find((item) => item.name === name);
    if (!record) return null;
    const meta = this.readMeta();
    const existing = meta.get(name);
    const updated: ReleaseMeta = existing
      ? { ...existing }
      : {
          name: record.name,
          size: record.size,
          updatedAt: record.updatedAt,
          notes: record.notes,
          available: record.available,
          ...(record.removedAt !== undefined ? { removedAt: record.removedAt } : {}),
        };
    if (patch.notes !== undefined) updated.notes = normalizeNotes(patch.notes);
    if (patch.version !== undefined) {
      if (patch.version === null || patch.version.trim() === "") {
        delete updated.version;
      } else {
        const normalized = normalizeReleaseVersion(patch.version);
        if (!normalized) throw new Error("版本号格式不正确");
        updated.version = normalized;
      }
    }
    updated.available = record.available;
    if (record.removedAt !== undefined) updated.removedAt = record.removedAt;
    else delete updated.removedAt;
    meta.set(name, updated);
    this.writeMeta(meta);
    return withResolvedVersion(updated);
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
      ...(existing?.version ? { version: existing.version } : {}),
      available: false,
      removedAt: Date.now(),
    };
    meta.set(name, release);
    this.writeMeta(meta);
    return withResolvedVersion(release);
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
