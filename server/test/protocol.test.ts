import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ServerToClientMessage } from "../src/collab/protocol";
import type { StageMapDoc } from "../src/rooms/stageMap";
import {
  createRoom,
  joinWs,
  registerAndSignIn,
  startTestServer,
  type TestServerContext,
  type TestUser,
} from "./helpers";

const NODE = "11111111-1111-4111-8111-111111111111";
const stage: StageMapDoc = {
  objects: { [NODE]: { _: "TextNode", uuid: NODE, text: "A" } },
  order: [NODE],
};

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("collaboration protocol capabilities", () => {
  let ctx: TestServerContext;
  let user: TestUser;
  let roomId: string;

  beforeAll(async () => {
    ctx = await startTestServer();
    user = await registerAndSignIn(ctx.server.apiUrl, "proto@example.com", "Proto");
    const room = await createRoom(ctx.server.collabUrl, user.token, stage);
    roomId = room.roomId;
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it("advertises lock and reconcile capabilities in joined", async () => {
    const ws = await joinWs(ctx.server.collabUrl, user.token, roomId);
    expect(ws.joined.protocolVersion).toBe(3);
    expect(ws.joined.capabilities).toEqual({ locks: true, reconcile: true, undoStack: true });
    expect(ws.joined.ownUndoState).toMatchObject({ canUndo: false, canRedo: false });
    ws.client.close();
    await delay(30);
  });

  it("accepts every client message type without invalid message errors", async () => {
    const ws = await joinWs(ctx.server.collabUrl, user.token, roomId);
    const observer = await joinWs(ctx.server.collabUrl, user.token, roomId);
    ws.client.send({ type: "ping" });
    await ws.client.next((msg) => msg.type === "pong");
    ws.client.send({ type: "cursor", x: 1, y: 2 });
    await observer.client.next((msg) => msg.type === "cursor");
    ws.client.send({ type: "cursor_chat", x: 1, y: 2, text: "hello" });
    await observer.client.next((msg) => msg.type === "cursor_chat");
    ws.client.send({ type: "viewport", x: 1, y: 2, scale: 1.5, width: 1280, height: 720 });
    const viewportMsg = await observer.client.next<Extract<ServerToClientMessage, { type: "viewport" }>>(
      (msg) => msg.type === "viewport",
    );
    expect(viewportMsg).toMatchObject({ x: 1, y: 2, scale: 1.5, width: 1280, height: 720 });
    const roomFile = path.join(ctx.dataDir, "rooms", `${roomId}.json`);
    const persistedBeforePreview = fs.readFileSync(roomFile, "utf8");
    const versionBeforePreview = ctx.server.roomManager.getRoom(roomId)?.version;
    ws.client.send({
      type: "preview",
      kind: "move",
      items: [{ uuid: NODE, x: 10, y: 20, width: 100, height: 50 }],
    });
    const previewMsg = await observer.client.next<Extract<ServerToClientMessage, { type: "preview" }>>(
      (msg) => msg.type === "preview",
    );
    expect(previewMsg).toMatchObject({
      kind: "move",
      items: [{ uuid: NODE, x: 10, y: 20, width: 100, height: 50 }],
    });
    ws.client.send({ type: "preview", kind: "move", items: [] });
    const previewClear = await observer.client.next<Extract<ServerToClientMessage, { type: "preview" }>>(
      (msg) => msg.type === "preview" && msg.items.length === 0,
    );
    expect(previewClear.items).toEqual([]);
    expect(ctx.server.roomManager.getRoom(roomId)?.version).toBe(versionBeforePreview);
    expect(fs.readFileSync(roomFile, "utf8")).toBe(persistedBeforePreview);
    ws.client.send({ type: "chat", text: "hi" });
    await observer.client.next((msg) => msg.type === "chat");
    ws.client.send({ type: "view_invite", targetSessionId: null });
    await observer.client.next((msg) => msg.type === "view_invite");
    ws.client.send({ type: "undo", requestId: "undo-empty" });
    const undoResult = await ws.client.next<Extract<ServerToClientMessage, { type: "undo_result" }>>(
      (msg) => msg.type === "undo_result",
    );
    expect(undoResult.ok).toBe(false);
    ws.client.send({ type: "redo", requestId: "redo-empty" });
    await ws.client.next((msg) => msg.type === "undo_result" && msg.requestId === "redo-empty");
    ws.client.send({ type: "lock_acquire", objectIds: [NODE], requestId: "lock-1" });
    const lockResult = await ws.client.next<Extract<ServerToClientMessage, { type: "lock_result" }>>(
      (msg) => msg.type === "lock_result",
    );
    expect(lockResult.granted).toEqual([NODE]);
    ws.client.send({ type: "lock_renew", objectIds: [NODE] });
    ws.client.send({ type: "lock_release", objectIds: [NODE] });
    await ws.client.next((msg) => msg.type === "lock_changed" && msg.locks.length === 0);
    await delay(50);
    expect(ws.client.messages.filter((msg) => msg.type === "error")).toEqual([]);
    expect(observer.client.messages.filter((msg) => msg.type === "error")).toEqual([]);
    ws.client.close();
    observer.client.close();
    await delay(30);
  });

  it("returns a code for invalid messages and rejects oversized lock payloads", async () => {
    const ws = await joinWs(ctx.server.collabUrl, user.token, roomId);
    ws.client.send({ type: "select", ids: [NODE] } as never);
    const invalid = await ws.client.next<Extract<ServerToClientMessage, { type: "error" }>>(
      (msg) => msg.type === "error",
    );
    expect(invalid.message).toBe("无效的消息格式");
    expect(invalid.code).toBe("invalid_message");

    const tooMany = Array.from({ length: 501 }, (_, index) => `node-${index}`);
    ws.client.send({ type: "lock_acquire", objectIds: tooMany, requestId: "too-many" });
    const oversized = await ws.client.next<Extract<ServerToClientMessage, { type: "error" }>>(
      (msg) => msg.type === "error",
    );
    expect(oversized.code).toBe("invalid_message");

    ws.client.send({
      type: "preview",
      kind: "move",
      items: [{ uuid: NODE, x: 0, y: 0, width: 0, height: 10 }],
    });
    const zeroSizePreview = await ws.client.next<Extract<ServerToClientMessage, { type: "error" }>>(
      (msg) => msg.type === "error",
    );
    expect(zeroSizePreview.code).toBe("invalid_message");

    const tooManyPreviewItems = Array.from({ length: 2001 }, (_, index) => ({
      uuid: `node-${index}`,
      x: index,
      y: index,
      width: 10,
      height: 10,
    }));
    ws.client.send({ type: "preview", kind: "move", items: tooManyPreviewItems });
    const oversizedPreview = await ws.client.next<Extract<ServerToClientMessage, { type: "error" }>>(
      (msg) => msg.type === "error",
    );
    expect(oversizedPreview.code).toBe("invalid_message");
    ws.client.close();
    await delay(30);
  });
});
