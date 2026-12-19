import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { hashPassword } from "better-auth/crypto";
import type { AuthUser } from "../auth/session";
import { ensureDir } from "../storage/jsonStore";
import { RoomError } from "../rooms/RoomManager";

export type UserRole = "admin" | "user";
export type AuthProvider = "local" | "official";

export interface UserMeta {
  userId: string;
  email: string;
  name: string;
  role: UserRole;
  provider: AuthProvider;
  disabled: boolean;
  createdAt: number;
  updatedAt: number;
}

const META_SCHEMA_SQL = `
create table if not exists user_meta (
  userId text not null primary key,
  email text not null,
  name text not null,
  role text not null,
  provider text not null,
  disabled integer not null,
  createdAt integer not null,
  updatedAt integer not null
);
`;

interface UserMetaRow {
  userId: string;
  email: string;
  name: string;
  role: string;
  provider: string;
  disabled: number;
  createdAt: number;
  updatedAt: number;
}

function toMeta(row: UserMetaRow): UserMeta {
  return {
    userId: row.userId,
    email: row.email,
    name: row.name,
    role: row.role === "admin" ? "admin" : "user",
    provider: row.provider === "local" ? "local" : "official",
    disabled: row.disabled !== 0,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class UserStore {
  private readonly db: DatabaseSync;

  constructor(metaDbPath: string, private readonly authDb?: DatabaseSync) {
    ensureDir(path.dirname(metaDbPath));
    this.db = new DatabaseSync(metaDbPath);
    this.db.exec(META_SCHEMA_SQL);
    this.bootstrapExistingLocalUsers();
  }

  close(): void {
    this.db.close();
  }

  hasLocalAccount(userId: string): boolean {
    if (!this.authDb) return false;
    try {
      const row = this.authDb
        .prepare("select 1 as ok from account where userId = ? and providerId = ? limit 1")
        .get(userId, "credential") as { ok?: number } | undefined;
      return Boolean(row);
    } catch {
      return false;
    }
  }

  private bootstrapExistingLocalUsers(): void {
    if (!this.authDb) return;
    let rows: { id: string; email: string; name: string; createdAt?: string | number }[] = [];
    try {
      rows = this.authDb.prepare("select id, email, name, createdAt from user order by createdAt asc").all() as typeof rows;
    } catch {
      return;
    }
    for (const row of rows) {
      if (!row?.id || !row.email) continue;
      if (this.getUser(row.id)) continue;
      const createdAt =
        typeof row.createdAt === "number" ? row.createdAt : Date.parse(String(row.createdAt ?? "")) || Date.now();
      this.insertUser({ id: row.id, email: row.email, name: row.name ?? "" }, createdAt);
    }
  }

  private countAdmins(): number {
    const row = this.db.prepare("select count(*) as count from user_meta where role = ?").get("admin") as
      | { count?: number }
      | undefined;
    return Number(row?.count ?? 0);
  }

  private insertUser(user: AuthUser, createdAt = Date.now()): UserMeta {
    const now = Date.now();
    const provider: AuthProvider = this.hasLocalAccount(user.id) ? "local" : "official";
    const role: UserRole = provider === "local" && this.countAdmins() === 0 ? "admin" : "user";
    this.db
      .prepare(
        "insert or ignore into user_meta (userId, email, name, role, provider, disabled, createdAt, updatedAt) values (?, ?, ?, ?, ?, 0, ?, ?)",
      )
      .run(user.id, user.email, user.name, role, provider, createdAt, now);
    return this.getUser(user.id)!;
  }

  ensureUser(user: AuthUser): UserMeta {
    if (!user?.id) throw new RoomError(401, "未登录或登录已过期");
    const existing = this.getUser(user.id);
    if (!existing) {
      return this.insertUser(user);
    }
    const changed = existing.email !== user.email || existing.name !== user.name;
    const provider: AuthProvider = this.hasLocalAccount(user.id) ? "local" : existing.provider;
    if (changed || provider !== existing.provider) {
      this.db
        .prepare("update user_meta set email = ?, name = ?, provider = ?, updatedAt = ? where userId = ?")
        .run(user.email || existing.email, user.name || existing.name, provider, Date.now(), user.id);
    }
    return this.getUser(user.id)!;
  }

  registerLocalUser(user: AuthUser): UserMeta {
    return this.ensureUser(user);
  }

  getUser(userId: string): UserMeta | null {
    const row = this.db.prepare("select * from user_meta where userId = ?").get(userId) as UserMetaRow | undefined;
    return row ? toMeta(row) : null;
  }

  listUsers(): UserMeta[] {
    const rows = this.db.prepare("select * from user_meta order by createdAt asc").all() as unknown as UserMetaRow[];
    return rows.map(toMeta);
  }

  isAdmin(userId: string): boolean {
    const meta = this.getUser(userId);
    return meta?.role === "admin" && !meta.disabled;
  }

  isDisabled(userId: string): boolean {
    return this.getUser(userId)?.disabled === true;
  }

  setDisabled(userId: string, disabled: boolean): UserMeta {
    const meta = this.getUser(userId);
    if (!meta) throw new RoomError(404, "用户不存在");
    if (disabled && meta.role === "admin" && this.countAdmins() <= 1) {
      throw new RoomError(400, "不能停用唯一的管理员账号");
    }
    this.db
      .prepare("update user_meta set disabled = ?, updatedAt = ? where userId = ?")
      .run(disabled ? 1 : 0, Date.now(), userId);
    if (disabled) this.revokeSessions(userId);
    return this.getUser(userId)!;
  }

  setRole(userId: string, role: UserRole): UserMeta {
    const meta = this.getUser(userId);
    if (!meta) throw new RoomError(404, "用户不存在");
    if (role === "user" && meta.role === "admin" && this.countAdmins() <= 1) {
      throw new RoomError(400, "不能降级唯一的管理员账号");
    }
    this.db.prepare("update user_meta set role = ?, updatedAt = ? where userId = ?").run(role, Date.now(), userId);
    return this.getUser(userId)!;
  }

  renameUser(userId: string, name: string): UserMeta {
    const meta = this.getUser(userId);
    if (!meta) throw new RoomError(404, "用户不存在");
    const trimmed = name.trim();
    if (!trimmed) throw new RoomError(400, "昵称不能为空");
    this.db.prepare("update user_meta set name = ?, updatedAt = ? where userId = ?").run(trimmed, Date.now(), userId);
    if (this.authDb) {
      try {
        this.authDb.prepare("update user set name = ?, updatedAt = ? where id = ?").run(trimmed, Date.now(), userId);
      } catch {
        // 官方账号仅保存本地显示名
      }
    }
    return this.getUser(userId)!;
  }

  revokeSessions(userId: string): void {
    if (!this.authDb) return;
    try {
      this.authDb.prepare("delete from session where userId = ?").run(userId);
    } catch {
      // 官方账号没有本地会话表记录
    }
  }

  async resetLocalPassword(userId: string, newPassword: string): Promise<void> {
    const meta = this.getUser(userId);
    if (!meta) throw new RoomError(404, "用户不存在");
    if (!this.authDb || !this.hasLocalAccount(userId)) {
      throw new RoomError(400, "该账号为官方账号，请到官方平台重置密码");
    }
    if (newPassword.length < 8) throw new RoomError(400, "新密码至少 8 位");
    if (newPassword.length > 128) throw new RoomError(400, "新密码过长");
    const passwordHash = await hashPassword(newPassword);
    const now = Date.now();
    this.authDb
      .prepare("update account set password = ?, updatedAt = ? where userId = ? and providerId = ?")
      .run(passwordHash, now, userId, "credential");
    this.revokeSessions(userId);
    this.db.prepare("update user_meta set updatedAt = ? where userId = ?").run(now, userId);
  }
}
