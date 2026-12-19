export const ELEMENT_LOCK_TTL_MS = 20_000;
export const ELEMENT_LOCK_MAX_OBJECTS = 500;

export interface ElementLock {
  objectId: string;
  roomId: string;
  sessionId: string;
  userId: string;
  name: string;
  color: string;
  acquiredAt: number;
  expiresAt: number;
}

export interface LockHolder {
  sessionId: string;
  userId: string;
  name: string;
  color: string;
  expiresAt: number;
}

export interface LockDenied {
  objectId: string;
  holder: LockHolder;
}

function toHolder(lock: ElementLock): LockHolder {
  return {
    sessionId: lock.sessionId,
    userId: lock.userId,
    name: lock.name,
    color: lock.color,
    expiresAt: lock.expiresAt,
  };
}

export class ElementLockManager {
  private readonly rooms = new Map<string, Map<string, ElementLock>>();

  private room(roomId: string): Map<string, ElementLock> {
    let map = this.rooms.get(roomId);
    if (!map) {
      map = new Map();
      this.rooms.set(roomId, map);
    }
    return map;
  }

  prune(now = Date.now()): string[] {
    const changed: string[] = [];
    for (const [roomId, map] of this.rooms) {
      let removed = false;
      for (const [objectId, lock] of map) {
        if (lock.expiresAt <= now) {
          map.delete(objectId);
          removed = true;
        }
      }
      if (removed) changed.push(roomId);
      if (map.size === 0) this.rooms.delete(roomId);
    }
    return changed;
  }

  list(roomId: string, now = Date.now()): ElementLock[] {
    this.prune(now);
    return [...(this.rooms.get(roomId)?.values() ?? [])].map((lock) => ({ ...lock }));
  }

  acquire(
    roomId: string,
    holder: { sessionId: string; userId: string; name: string; color: string },
    objectIds: string[],
    ttlMs = ELEMENT_LOCK_TTL_MS,
    now = Date.now(),
  ): { granted: string[]; denied: LockDenied[] } {
    this.prune(now);
    const map = this.room(roomId);
    const granted: string[] = [];
    const denied: LockDenied[] = [];
    for (const objectId of objectIds) {
      if (!objectId) continue;
      const existing = map.get(objectId);
      if (existing && existing.sessionId !== holder.sessionId) {
        denied.push({ objectId, holder: toHolder(existing) });
        continue;
      }
      map.set(objectId, {
        objectId,
        roomId,
        sessionId: holder.sessionId,
        userId: holder.userId,
        name: holder.name,
        color: holder.color,
        acquiredAt: existing?.acquiredAt ?? now,
        expiresAt: now + ttlMs,
      });
      granted.push(objectId);
    }
    return { granted, denied };
  }

  renew(
    roomId: string,
    sessionId: string,
    objectIds: string[],
    ttlMs = ELEMENT_LOCK_TTL_MS,
    now = Date.now(),
  ): ElementLock[] {
    this.prune(now);
    const map = this.rooms.get(roomId);
    if (!map) return [];
    const renewed: ElementLock[] = [];
    for (const objectId of objectIds) {
      const lock = map.get(objectId);
      if (!lock || lock.sessionId !== sessionId) continue;
      lock.expiresAt = now + ttlMs;
      renewed.push({ ...lock });
    }
    return renewed;
  }

  release(roomId: string, sessionId: string, objectIds?: string[], now = Date.now()): boolean {
    this.prune(now);
    const map = this.rooms.get(roomId);
    if (!map) return false;
    let changed = false;
    if (!objectIds) {
      for (const [objectId, lock] of map) {
        if (lock.sessionId === sessionId) {
          map.delete(objectId);
          changed = true;
        }
      }
    } else {
      for (const objectId of objectIds) {
        const lock = map.get(objectId);
        if (lock && lock.sessionId === sessionId) {
          map.delete(objectId);
          changed = true;
        }
      }
    }
    if (map.size === 0) this.rooms.delete(roomId);
    return changed;
  }

  releaseSession(roomId: string, sessionId: string): boolean {
    return this.release(roomId, sessionId);
  }

  removeObjects(roomId: string, objectIds: Iterable<string>): boolean {
    const map = this.rooms.get(roomId);
    if (!map) return false;
    let changed = false;
    for (const objectId of objectIds) {
      if (map.delete(objectId)) changed = true;
    }
    if (map.size === 0) this.rooms.delete(roomId);
    return changed;
  }

  checkLocked(
    roomId: string,
    sessionId: string | null | undefined,
    objectIds: Iterable<string>,
    now = Date.now(),
  ): LockDenied[] {
    this.prune(now);
    const map = this.rooms.get(roomId);
    if (!map) return [];
    const denied: LockDenied[] = [];
    for (const objectId of objectIds) {
      const lock = map.get(objectId);
      if (lock && lock.sessionId !== sessionId) {
        denied.push({ objectId, holder: toHolder(lock) });
      }
    }
    return denied;
  }

  hasAnyLock(roomId: string): boolean {
    return (this.rooms.get(roomId)?.size ?? 0) > 0;
  }

  clearRoom(roomId: string): void {
    this.rooms.delete(roomId);
  }
}
