import crypto from "node:crypto";
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import type { AuthUser, AuthVerifier } from "../auth/session";
import type { ServerConfig } from "../config";
import type { PresenceConnection, PresenceRegistry } from "../presence/PresenceRegistry";
import type { RoomManager } from "../rooms/RoomManager";
import type { StatsCollector } from "../stats/StatsCollector";
import { clientMessageSchema, type CollabPresence, type ServerToClientMessage } from "./protocol";

export interface CollabWsDeps {
  config: ServerConfig;
  verifier: AuthVerifier;
  roomManager: RoomManager;
  registry: PresenceRegistry;
  stats: StatsCollector;
}

class WsConnection implements PresenceConnection {
  sessionId = "";
  presence!: CollabPresence;
  user: AuthUser | null = null;
  roomId: string | null = null;
  lastActiveAt = Date.now();

  constructor(
    readonly ws: WebSocket,
    private readonly stats: StatsCollector,
  ) {}

  send(message: ServerToClientMessage): void {
    this.sendRaw(JSON.stringify(message));
  }

  sendRaw(data: string): void {
    if (this.ws.readyState === WebSocket.OPEN) {
      this.stats.recordBytesOut(Buffer.byteLength(data));
      this.ws.send(data);
    }
  }

  disconnect(): void {
    this.ws.close(4004, "room closed");
  }
}

function rawDataToString(data: RawData): string {
  if (typeof data === "string") return data;
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString("utf8");
  return data.toString("utf8");
}

export function attachCollabWs(server: Server, deps: CollabWsDeps): () => void {
  const { config, verifier, roomManager, registry, stats } = deps;
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: Math.max(64 * 1024 * 1024, config.maxAttachmentBytes),
  });
  const connections = new Set<WsConnection>();

  function leaveCurrentRoom(conn: WsConnection): void {
    if (!conn.roomId) return;
    const roomId = conn.roomId;
    conn.roomId = null;
    registry.remove(roomId, conn.sessionId);
    conn.sessionId = "";
  }

  function sendError(conn: WsConnection, message: string): void {
    conn.send({ type: "error", message });
  }

  async function handleClientMessage(conn: WsConnection, text: string): Promise<void> {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      sendError(conn, "无效的消息格式");
      return;
    }
    const parsed = clientMessageSchema.safeParse(json);
    if (!parsed.success) {
      sendError(conn, "无效的消息格式");
      return;
    }
    conn.lastActiveAt = Date.now();
    const msg = parsed.data;

    switch (msg.type) {
      case "auth": {
        const user = await verifier.verify(msg.token);
        if (!user) {
          sendError(conn, "认证失败");
          conn.ws.close(4001, "auth failed");
          return;
        }
        conn.user = user;
        conn.send({ type: "auth_ok", user: { id: user.id, email: user.email, name: user.name } });
        return;
      }
      case "join": {
        if (!conn.user) {
          sendError(conn, "请先认证");
          conn.ws.close(4001, "not authenticated");
          return;
        }
        const room = roomManager.getRoom(msg.roomId);
        if (!room) {
          sendError(conn, "房间不存在");
          conn.ws.close(4003, "join failed");
          return;
        }
        const member = room.findMember(conn.user.id);
        if (!member) {
          sendError(conn, "你不是该房间成员");
          conn.ws.close(4003, "join failed");
          return;
        }
        if (conn.roomId) leaveCurrentRoom(conn);
        conn.roomId = room.roomId;
        conn.sessionId = crypto.randomUUID();
        const color = registry.pickColor(room.roomId);
        conn.presence = {
          sessionId: conn.sessionId,
          userId: conn.user.id,
          role: member.role,
          name: member.name || conn.user.name,
          email: member.email || conn.user.email,
          color,
        };
        registry.add(room.roomId, conn);
        conn.send({
          type: "joined",
          roomId: room.roomId,
          version: room.version,
          stage: structuredClone(room.data.stage),
          tags: [...room.data.tags],
          references: structuredClone(room.data.references),
          members: room.data.members.map((item) => ({ ...item })),
          presences: registry.list(room.roomId),
          you: { ...conn.presence },
          room: room.toSummary(),
          editRequests: room.data.editRequests.map((item) => ({ ...item })),
          chatHistory: roomManager.listChat(room.roomId),
        });
        return;
      }
      case "op": {
        if (!conn.user || !conn.roomId) {
          sendError(conn, "尚未加入房间");
          return;
        }
        const result = roomManager.applyOp(conn.roomId, conn.user.id, msg.baseVersion, msg.delta);
        if (result.ok) {
          stats.recordOp();
          registry.broadcast(conn.roomId, {
            type: "op",
            version: result.version,
            delta: msg.delta,
            from: conn.user.id,
            opId: msg.opId,
          });
          return;
        }
        if (result.kind === "conflict" && result.snapshot) {
          conn.send({
            type: "reject",
            baseVersion: msg.baseVersion,
            serverVersion: result.serverVersion,
            reason: result.reason,
            stage: result.snapshot.stage,
            tags: result.snapshot.tags,
            references: result.snapshot.references,
          });
        } else {
          conn.send({
            type: "reject",
            baseVersion: msg.baseVersion,
            serverVersion: result.serverVersion,
            reason: result.reason,
          });
        }
        return;
      }
      case "cursor": {
        if (!conn.roomId) return;
        registry.broadcast(conn.roomId, { type: "cursor", sessionId: conn.sessionId, x: msg.x, y: msg.y }, conn.sessionId);
        return;
      }
      case "cursor_chat": {
        if (!conn.roomId) return;
        registry.broadcast(
          conn.roomId,
          { type: "cursor_chat", sessionId: conn.sessionId, x: msg.x, y: msg.y, text: msg.text.slice(0, 200) },
          conn.sessionId,
        );
        return;
      }
      case "viewport": {
        if (!conn.roomId) return;
        registry.broadcast(
          conn.roomId,
          { type: "viewport", sessionId: conn.sessionId, x: msg.x, y: msg.y, scale: msg.scale },
          conn.sessionId,
        );
        return;
      }
      case "chat": {
        if (!conn.roomId) return;
        const text = msg.text.trim().slice(0, 2000);
        if (!text) return;
        const message = {
          id: crypto.randomUUID(),
          sessionId: conn.sessionId,
          userId: conn.presence.userId,
          name: conn.presence.name || conn.presence.email,
          text,
          createdAt: Date.now(),
        };
        roomManager.appendChat(conn.roomId, message);
        registry.broadcast(conn.roomId, { type: "chat", message });
        return;
      }
      case "view_invite": {
        if (!conn.roomId) return;
        registry.broadcast(
          conn.roomId,
          { type: "view_invite", sessionId: conn.sessionId, targetSessionId: msg.targetSessionId ?? null },
          conn.sessionId,
        );
        return;
      }
      case "ping": {
        conn.send({ type: "pong" });
        return;
      }
    }
  }

  function onConnection(ws: WebSocket): void {
    const conn = new WsConnection(ws, stats);
    connections.add(conn);
    stats.recordConnection(1);
    let chain: Promise<void> = Promise.resolve();

    ws.on("message", (data) => {
      const text = rawDataToString(data);
      stats.recordBytesIn(Buffer.byteLength(text));
      chain = chain
        .then(() => handleClientMessage(conn, text))
        .catch((error) => {
          console.error("[ws] message handling failed", error);
          sendError(conn, "服务器处理消息失败");
        });
    });
    ws.on("close", () => {
      leaveCurrentRoom(conn);
      connections.delete(conn);
      stats.recordConnection(-1);
    });
    ws.on("error", (error) => {
      console.error("[ws] socket error", error);
    });
  }

  wss.on("connection", onConnection);

  const onUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    let pathname = "";
    try {
      pathname = new URL(request.url ?? "/", "http://localhost").pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== "/ws") {
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, request);
    });
  };
  server.on("upgrade", onUpgrade);

  const sweepIntervalMs = Math.max(200, Math.min(5000, Math.floor(config.heartbeatTimeoutMs / 4)));
  const heartbeatTimer = setInterval(() => {
    const now = Date.now();
    for (const conn of connections) {
      if (now - conn.lastActiveAt > config.heartbeatTimeoutMs) {
        conn.ws.close(4000, "heartbeat timeout");
      }
    }
  }, sweepIntervalMs);

  return () => {
    clearInterval(heartbeatTimer);
    server.off("upgrade", onUpgrade);
    for (const conn of connections) {
      conn.ws.close();
    }
    connections.clear();
    wss.close();
  };
}
