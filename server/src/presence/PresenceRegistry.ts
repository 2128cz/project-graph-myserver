import type { CollabMember, CollabPresence, ServerToClientMessage } from "../collab/protocol";

export interface PresenceConnection {
  readonly sessionId: string;
  readonly presence: CollabPresence;
  send(message: ServerToClientMessage): void;
  sendRaw(data: string): void;
  disconnect?(): void;
}

const PRESENCE_COLORS = [
  "#3b82f6",
  "#ef4444",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#ec4899",
  "#06b6d4",
  "#84cc16",
];

export class PresenceRegistry {
  private readonly rooms = new Map<string, Map<string, PresenceConnection>>();

  private roomMap(roomId: string): Map<string, PresenceConnection> {
    let map = this.rooms.get(roomId);
    if (!map) {
      map = new Map();
      this.rooms.set(roomId, map);
    }
    return map;
  }

  pickColor(roomId: string): string {
    const counts = new Map<string, number>(PRESENCE_COLORS.map((color) => [color, 0]));
    for (const conn of this.roomMap(roomId).values()) {
      const color = conn.presence.color;
      counts.set(color, (counts.get(color) ?? 0) + 1);
    }
    let best = PRESENCE_COLORS[0];
    let bestCount = Number.POSITIVE_INFINITY;
    for (const color of PRESENCE_COLORS) {
      const count = counts.get(color) ?? 0;
      if (count < bestCount) {
        best = color;
        bestCount = count;
      }
    }
    return best;
  }

  add(roomId: string, conn: PresenceConnection): void {
    const map = this.roomMap(roomId);
    map.set(conn.sessionId, conn);
    this.broadcast(roomId, { type: "presence", event: "join", presence: conn.presence }, conn.sessionId);
  }

  remove(roomId: string, sessionId: string): void {
    const map = this.rooms.get(roomId);
    if (!map) return;
    const conn = map.get(sessionId);
    if (!conn) return;
    map.delete(sessionId);
    if (map.size === 0) {
      this.rooms.delete(roomId);
    }
    this.broadcast(roomId, { type: "presence", event: "leave", presence: conn.presence });
  }

  list(roomId: string): CollabPresence[] {
    return [...this.roomMap(roomId).values()].map((conn) => conn.presence);
  }

  connections(roomId: string): PresenceConnection[] {
    return [...this.roomMap(roomId).values()];
  }

  onlineCount(roomId: string): number {
    return this.rooms.get(roomId)?.size ?? 0;
  }

  totalConnections(): number {
    let total = 0;
    for (const map of this.rooms.values()) total += map.size;
    return total;
  }

  syncMember(roomId: string, member: CollabMember): void {
    const map = this.rooms.get(roomId);
    if (map) {
      for (const conn of map.values()) {
        if (conn.presence.userId !== member.userId) continue;
        conn.presence.role = member.role;
        conn.presence.name = member.name;
        conn.presence.email = member.email;
      }
    }
    this.broadcast(roomId, { type: "member_update", member: { ...member } });
  }

  closeRoom(roomId: string): void {
    const map = this.rooms.get(roomId);
    if (!map) return;
    const conns = [...map.values()];
    map.clear();
    this.rooms.delete(roomId);
    for (const conn of conns) conn.disconnect?.();
  }

  broadcast(roomId: string, message: ServerToClientMessage, exceptSessionId?: string): void {
    const map = this.rooms.get(roomId);
    if (!map) return;
    const raw = JSON.stringify(message);
    for (const conn of map.values()) {
      if (exceptSessionId && conn.sessionId === exceptSessionId) continue;
      conn.sendRaw(raw);
    }
  }
}
