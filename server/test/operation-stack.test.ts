import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ServerToClientMessage } from "../src/collab/protocol";
import { diffStageMap, type StageMapDoc } from "../src/rooms/stageMap";
import {
  createRoom,
  joinRoom,
  joinWs,
  registerAndSignIn,
  startTestServer,
  type TestServerContext,
  type TestUser,
} from "./helpers";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const E = "33333333-3333-4333-8333-333333333333";

function node(uuid: string, text: string) {
  return { _: "TextNode", uuid, text };
}

function edge(uuid: string, from: string, to: string) {
  return {
    _: "LineEdge",
    uuid,
    associationList: [{ $u: from }, { $u: to }],
    text: "",
  };
}

describe("per-user collaboration operation stacks", () => {
  let ctx: TestServerContext;
  let alice: TestUser;
  let bob: TestUser;
  let aliceWs: Awaited<ReturnType<typeof joinWs>>;
  let bobWs: Awaited<ReturnType<typeof joinWs>>;
  let roomId: string;
  let inviteCode: string;
  let bobEditOpId: string;

  async function sendOp(
    ws: Awaited<ReturnType<typeof joinWs>>,
    before: StageMapDoc,
    after: StageMapDoc,
    baseVersion: number,
    opId: string,
  ) {
    ws.client.send({ type: "op", baseVersion, delta: diffStageMap(before, after), opId });
    await ws.client.next((msg) => msg.type === "op" && msg.opId === opId);
  }

  beforeAll(async () => {
    ctx = await startTestServer();
    alice = await registerAndSignIn(ctx.server.apiUrl, "alice-stack@example.com", "Alice");
    bob = await registerAndSignIn(ctx.server.apiUrl, "bob-stack@example.com", "Bob");
    const room = await createRoom(ctx.server.collabUrl, alice.token);
    roomId = room.roomId;
    inviteCode = room.inviteCode;
    await joinRoom(ctx.server.collabUrl, bob.token, inviteCode);
    aliceWs = await joinWs(ctx.server.collabUrl, alice.token, roomId);
    bobWs = await joinWs(ctx.server.collabUrl, bob.token, roomId);
  });

  afterAll(async () => {
    aliceWs?.client.close();
    bobWs?.client.close();
    await ctx.cleanup();
  });

  it("undoes own node creation with dependent edges and restores both on redo", async () => {
    const empty: StageMapDoc = { objects: {}, order: [] };
    const withA: StageMapDoc = {
      objects: { [A]: node(A, "helloworld") },
      order: [A],
    };
    await sendOp(aliceWs, empty, withA, 0, "alice-create-a");
    await aliceWs.client.next(
      (msg) => msg.type === "undo_state" && msg.userId === alice.user.id && msg.state.canUndo,
    );

    const bobAfter: StageMapDoc = {
      objects: {
        [A]: node(A, "helloworld-edited-by-bob"),
        [B]: node(B, "image-node"),
        [E]: edge(E, A, B),
      },
      order: [A, B, E],
    };
    bobEditOpId = "bob-edit-a-add-edge";
    await sendOp(bobWs, withA, bobAfter, 1, bobEditOpId);
    await bobWs.client.next(
      (msg) => msg.type === "undo_state" && msg.userId === bob.user.id && msg.state.canUndo,
    );

    aliceWs.client.send({ type: "undo", requestId: "alice-undo-1" });
    const undoResult = await aliceWs.client.next<Extract<ServerToClientMessage, { type: "undo_result" }>>(
      (msg) => msg.type === "undo_result" && msg.requestId === "alice-undo-1",
    );
    expect(undoResult.ok).toBe(true);
    expect(undoResult.cascaded).toEqual(expect.arrayContaining([A, E]));
    await aliceWs.client.next((msg) => msg.type === "op" && msg.version === 3);
    const afterUndo = ctx.server.roomManager.getRoom(roomId)!.data.stage;
    expect(Object.keys(afterUndo.objects)).toEqual([B]);
    expect(afterUndo.objects[A]).toBeUndefined();
    expect(afterUndo.objects[E]).toBeUndefined();

    aliceWs.client.send({ type: "redo", requestId: "alice-redo-1" });
    const redoResult = await aliceWs.client.next<Extract<ServerToClientMessage, { type: "undo_result" }>>(
      (msg) => msg.type === "undo_result" && msg.requestId === "alice-redo-1",
    );
    expect(redoResult.ok).toBe(true);
    await aliceWs.client.next((msg) => msg.type === "op" && msg.version === 4);
    const afterRedo = ctx.server.roomManager.getRoom(roomId)!.data.stage;
    expect(afterRedo.objects[A]).toMatchObject({ text: "helloworld-edited-by-bob" });
    expect(afterRedo.objects[B]).toMatchObject({ text: "image-node" });
    expect(afterRedo.objects[E]).toEqual(edge(E, A, B));
    expect(afterRedo.order).toEqual([A, B, E]);
  });

  it("rejects undoing another user's operation", async () => {
    aliceWs.client.send({ type: "undo", requestId: "alice-undo-bob", targetOpId: bobEditOpId });
    const result = await aliceWs.client.next<Extract<ServerToClientMessage, { type: "undo_result" }>>(
      (msg) => msg.type === "undo_result" && msg.requestId === "alice-undo-bob",
    );
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("只能撤销自己");
  });

  it("skips undo when another user changed the same field afterwards", async () => {
    const base: StageMapDoc = { objects: { [A]: node(A, "base") }, order: [A] };
    const room2 = await createRoom(ctx.server.collabUrl, alice.token, base);
    await joinRoom(ctx.server.collabUrl, bob.token, room2.inviteCode);
    const a2 = await joinWs(ctx.server.collabUrl, alice.token, room2.roomId);
    const b2 = await joinWs(ctx.server.collabUrl, bob.token, room2.roomId);
    const stage1: StageMapDoc = { objects: { [A]: node(A, "alice") }, order: [A] };
    await sendOp(a2, base, stage1, 0, "alice-edit");
    const stage2: StageMapDoc = { objects: { [A]: node(A, "bob") }, order: [A] };
    await sendOp(b2, stage1, stage2, 1, "bob-edit");

    a2.client.send({ type: "undo", requestId: "alice-conflict-undo" });
    const result = await a2.client.next<Extract<ServerToClientMessage, { type: "undo_result" }>>(
      (msg) => msg.type === "undo_result" && msg.requestId === "alice-conflict-undo",
    );
    expect(result.ok).toBe(false);
    expect(result.skipped?.some((item) => item.uuid === A)).toBe(true);
    expect(ctx.server.roomManager.getRoom(room2.roomId)!.data.stage.objects[A]).toMatchObject({ text: "bob" });
    a2.client.close();
    b2.client.close();
  });

  it("restores own undo state after reconnecting", async () => {
    const reconnected = await joinWs(ctx.server.collabUrl, alice.token, roomId);
    expect(reconnected.joined.ownUndoState).toMatchObject({ canUndo: true, canRedo: false });
    reconnected.client.close();
  });
});
