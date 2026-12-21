import crypto from "node:crypto";
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import type { AuthUser, AuthVerifier } from "../auth/session";
import type { ServerConfig } from "../config";
import { logger } from "../logger";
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
  readonly connId = crypto.randomUUID().slice(0, 8);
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
    logger.info("ws", "离开房间", {
      connId: conn.connId,
      roomId,
      userId: conn.user?.id,
      sessionId: conn.sessionId,
    });
    conn.roomId = null;
    const released = roomManager.locks.releaseSession(roomId, conn.sessionId);
    registry.remove(roomId, conn.sessionId);
    if (released) {
      registry.broadcast(roomId, { type: "lock_changed", locks: roomManager.locks.list(roomId) });
    }
    conn.sessionId = "";
  }

  function sendError(conn: WsConnection, message: string, code?: string): void {
    conn.send({ type: "error", message, ...(code ? { code } : {}) });
  }

  async function handleClientMessage(conn: WsConnection, text: string): Promise<void> {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      sendError(conn, "无效的消息格式", "invalid_json");
      return;
    }
    const parsed = clientMessageSchema.safeParse(json);
    if (!parsed.success) {
      logger.warn("ws", "消息格式校验失败", {
        connId: conn.connId,
        issues: parsed.error.issues.slice(0, 5).map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      });
      sendError(conn, "无效的消息格式", "invalid_message");
      return;
    }
    conn.lastActiveAt = Date.now();
    const msg = parsed.data;

    switch (msg.type) {
      case "auth": {
        const user = await verifier.verify(msg.token);
        if (!user) {
          logger.warn("ws", "认证失败", { connId: conn.connId });
          sendError(conn, "认证失败");
          conn.ws.close(4001, "auth failed");
          return;
        }
        conn.user = user;
        logger.info("ws", "认证成功", { connId: conn.connId, userId: user.id, email: user.email });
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
          logger.warn("ws", "加入房间失败：房间不存在", { connId: conn.connId, roomId: msg.roomId });
          sendError(conn, "房间不存在");
          conn.ws.close(4003, "join failed");
          return;
        }
        const member = room.findMember(conn.user.id);
        if (!member) {
          logger.warn("ws", "加入房间失败：非房间成员", {
            connId: conn.connId,
            roomId: room.roomId,
            userId: conn.user.id,
          });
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
        logger.info("ws", "加入房间", {
          connId: conn.connId,
          roomId: room.roomId,
          roomCode: room.data.roomCode,
          title: room.data.title,
          userId: conn.user.id,
          role: member.role,
          sessionId: conn.sessionId,
          online: registry.onlineCount(room.roomId),
        });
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
          locks: roomManager.locks.list(room.roomId),
          protocolVersion: 3,
          capabilities: { locks: true, reconcile: true, undoStack: true },
          ownUndoState: roomManager.getUndoState(room.roomId, conn.user.id),
        });
        return;
      }
      case "op": {
        if (!conn.user || !conn.roomId) {
          sendError(conn, "尚未加入房间");
          return;
        }
        const result = roomManager.applyOp(
          conn.roomId,
          conn.user.id,
          msg.baseVersion,
          msg.delta,
          conn.sessionId,
          msg.opId,
        );
        if (result.ok) {
          stats.recordOp();
          logger.info("ws", "同步提交", {
            roomId: conn.roomId,
            userId: conn.user.id,
            baseVersion: msg.baseVersion,
            version: result.version,
            bytes: Buffer.byteLength(text),
            opId: msg.opId,
          });
          registry.broadcast(conn.roomId, {
            type: "op",
            version: result.version,
            delta: msg.delta,
            from: conn.user.id,
            opId: msg.opId,
          });
          registry.broadcast(conn.roomId, {
            type: "undo_state",
            userId: conn.user.id,
            state: roomManager.getUndoState(conn.roomId, conn.user.id),
          });
          return;
        }
        logger.warn("ws", "同步提交被拒绝", {
          roomId: conn.roomId,
          userId: conn.user.id,
          baseVersion: msg.baseVersion,
          serverVersion: result.serverVersion,
          reason: result.reason,
        });
        if (result.kind === "conflict" && result.snapshot) {
          conn.send({
            type: "reject",
            baseVersion: msg.baseVersion,
            serverVersion: result.serverVersion,
            reason: result.reason,
            reasonKind: "conflict",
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
            reasonKind: result.kind === "locked" ? "locked" : "rejected",
            locks: result.kind === "locked" ? result.locks : undefined,
          });
        }
        return;
      }
      case "undo":
      case "redo": {
        if (!conn.user || !conn.roomId || !conn.sessionId) {
          sendError(conn, "尚未加入房间");
          return;
        }
        const targetOpId = msg.targetOpId ?? undefined;
        const result =
          msg.type === "undo"
            ? roomManager.undoRoom(conn.roomId, conn.user.id, targetOpId)
            : roomManager.redoRoom(conn.roomId, conn.user.id, targetOpId);
        if (result.ok) {
          conn.send({
            type: "undo_result",
            requestId: msg.requestId,
            action: msg.type,
            ok: true,
            version: result.version,
            skipped: result.skipped,
            cascaded: result.cascaded,
            targetOpId: result.targetOpId,
          });
          if (result.delta) {
            registry.broadcast(conn.roomId, {
              type: "op",
              version: result.version,
              delta: result.delta,
              from: conn.user.id,
              opId: `${msg.type}:${msg.requestId}`,
            });
            registry.broadcast(conn.roomId, {
              type: "undo_state",
              userId: conn.user.id,
              state: roomManager.getUndoState(conn.roomId, conn.user.id),
            });
          }
          stats.recordOp();
          return;
        }
        conn.send({
          type: "undo_result",
          requestId: msg.requestId,
          action: msg.type,
          ok: false,
          version: result.version,
          reason: result.reason,
          skipped: result.skipped,
        });
        return;
      }
      case "lock_acquire": {
        if (!conn.user || !conn.roomId || !conn.sessionId) {
          sendError(conn, "尚未加入房间");
          return;
        }
        if (conn.presence.role === "viewer") {
          conn.send({ type: "lock_result", requestId: msg.requestId, granted: [], denied: [] });
          return;
        }
        const result = roomManager.locks.acquire(
          conn.roomId,
          {
            sessionId: conn.sessionId,
            userId: conn.user.id,
            name: conn.presence.name || conn.user.name,
            color: conn.presence.color,
          },
          msg.objectIds,
        );
        conn.send({ type: "lock_result", requestId: msg.requestId, granted: result.granted, denied: result.denied });
        if (result.granted.length > 0) {
          registry.broadcast(conn.roomId, { type: "lock_changed", locks: roomManager.locks.list(conn.roomId) });
        }
        return;
      }
      case "lock_renew": {
        if (!conn.user || !conn.roomId || !conn.sessionId) return;
        const renewed = roomManager.locks.renew(conn.roomId, conn.sessionId, msg.objectIds);
        if (renewed.length > 0) {
          registry.broadcast(conn.roomId, { type: "lock_changed", locks: roomManager.locks.list(conn.roomId) });
        }
        return;
      }
      case "lock_release": {
        if (!conn.user || !conn.roomId || !conn.sessionId) return;
        const released = roomManager.locks.release(conn.roomId, conn.sessionId, msg.objectIds);
        if (released) {
          registry.broadcast(conn.roomId, { type: "lock_changed", locks: roomManager.locks.list(conn.roomId) });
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
          {
            type: "viewport",
            sessionId: conn.sessionId,
            x: msg.x,
            y: msg.y,
            scale: msg.scale,
            ...(msg.width !== undefined ? { width: msg.width } : {}),
            ...(msg.height !== undefined ? { height: msg.height } : {}),
          },
          conn.sessionId,
        );
        return;
      }
      case "preview": {
        if (!conn.roomId) return;
        registry.broadcast(
          conn.roomId,
          { type: "preview", sessionId: conn.sessionId, kind: msg.kind, items: msg.items },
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
        logger.info("ws", "聊天消息", {
          roomId: conn.roomId,
          userId: conn.user?.id,
          length: text.length,
        });
        registry.broadcast(conn.roomId, { type: "chat", message });
        return;
      }
      case "view_invite": {
        if (!conn.roomId) return;
        logger.info("ws", "视角邀请", {
          roomId: conn.roomId,
          userId: conn.user?.id,
          targetSessionId: msg.targetSessionId,
        });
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
    logger.info("ws", "新连接", { connId: conn.connId, connections: connections.size });
    let chain: Promise<void> = Promise.resolve();

    ws.on("message", (data) => {
      const text = rawDataToString(data);
      stats.recordBytesIn(Buffer.byteLength(text));
      chain = chain
        .then(() => handleClientMessage(conn, text))
        .catch((error) => {
          logger.error("ws", "消息处理失败", error, { connId: conn.connId });
          sendError(conn, "服务器处理消息失败");
        });
    });
    ws.on("close", (code) => {
      leaveCurrentRoom(conn);
      connections.delete(conn);
      stats.recordConnection(-1);
      logger.info("ws", "连接断开", { connId: conn.connId, code, connections: connections.size });
    });
    ws.on("error", (error) => {
      logger.error("ws", "连接异常", error, { connId: conn.connId });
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
    for (const roomId of roomManager.locks.prune(now)) {
      registry.broadcast(roomId, { type: "lock_changed", locks: roomManager.locks.list(roomId, now) });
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
