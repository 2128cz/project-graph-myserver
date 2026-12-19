import fs from "node:fs";
import path from "node:path";
import { ensureDir } from "../storage/jsonStore";

export interface ReleaseMeta {
  name: string;
  size: number;
  updatedAt: number;
}

const SAFE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,159}$/;

function validateName(name: string): void {
  if (!SAFE_NAME_RE.test(name) || name.includes("..")) {
    throw new Error("文件名不合法");
  }
}

export class ReleaseStore {
  private readonly dir: string;

  constructor(dataDir: string) {
    this.dir = path.join(dataDir, "releases");
    ensureDir(this.dir);
  }

  private filePath(name: string): string {
    validateName(name);
    return path.join(this.dir, name);
  }

  list(): ReleaseMeta[] {
    const result: ReleaseMeta[] = [];
    for (const name of fs.readdirSync(this.dir)) {
      if (!SAFE_NAME_RE.test(name)) continue;
      try {
        const stat = fs.statSync(this.filePath(name));
        if (!stat.isFile()) continue;
        result.push({ name, size: stat.size, updatedAt: stat.mtimeMs });
      } catch {
        continue;
      }
    }
    return result.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  save(name: string, data: Buffer): ReleaseMeta {
    const file = this.filePath(name);
    fs.writeFileSync(file, data);
    return { name, size: data.length, updatedAt: Date.now() };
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

  delete(name: string): boolean {
    let file: string;
    try {
      file = this.filePath(name);
    } catch {
      return false;
    }
    if (!fs.existsSync(file)) return false;
    fs.unlinkSync(file);
    return true;
  }
}
