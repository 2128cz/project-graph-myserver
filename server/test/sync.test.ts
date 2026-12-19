import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ServerToClientMessage } from "../src/collab/protocol";
import { diffStageMap, type StageMapDoc } from "../src/rooms/stageMap";
import {
  createRoom,
  joinRoom,
  joinWs,
  registerAndSignIn,
  startTestServer,
  TestWsClient,
  type TestServerContext,
  type TestUser,
} from "./helpers";

const NODE_A = "11111111-1111-4111-8111-111111111111";
const NODE_B = "22222222-2222-4222-8222-222222222222";
const emptyStage: StageMapDoc = { objects: {}, order: [] };
const stageWithA: StageMapDoc = {
  objects: { [NODE_A]: { _: "TextNode", uuid: NODE_A, text: "A" } },
  order: [NODE_A],
};
const stageWithAB: StageMapDoc = {
  objects: {
    [NODE_A]: { _: "TextNode", uuid: NODE_A, text: "A" },
    [NODE_B]: { _: "TextNode", uuid: NODE_B, text: "B" },
  },
  order: [NODE_A, NODE_B],
};

type Joined = Extract<ServerToClientMessage, { type: "joined" }>;
type OpMessage = Extract<ServerToClientMessage, { type: "op" }>;
type RejectMessage = Extract<ServerToClientMessage, { type: "reject" }>;

async function delay(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

describe("collaboration websocket sync", () => {
  let ctx: TestServerContext;
  let alice: TestUser;
  let bob: TestUser;
  let roomId: string;
  let inviteCode: string;

  beforeAll(async () => {
    ctx = await startTestServer();
    alice = await registerAndSignIn(ctx.server.apiUrl, "alice@example.com", "Alice");
    bob = await registerAndSignIn(ctx.server.apiUrl, "bob@example.com", "Bob");
    const room = await createRoom(ctx.server.collabUrl, alice.token, emptyStage);
    roomId = room.roomId;
    inviteCode = room.inviteCode;
    await joinRoom(ctx.server.collabUrl, bob.token, inviteCode);
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it("handshakes auth then join and broadcasts presence", async () => {
    const aliceWs = await joinWs(ctx.server.collabUrl, alice.token, roomId);
    expect(aliceWs.joined.roomId).toBe(roomId);
    expect(aliceWs.joined.version).toBe(0);
    expect(aliceWs.joined.members.map((member) => member.userId).sort()).toEqual(
      [alice.user.id, bob.user.id].sort(),
    );
    expect(aliceWs.joined.presences).toHaveLength(1);
    expect(aliceWs.joined.you).toMatchObject({
      userId: alice.user.id,
      role: "owner",
      name: "Alice",
      email: "alice@example.com",
    });
    expect(aliceWs.joined.you.sessionId).toBe(aliceWs.joined.presences[0].sessionId);

    const bobWs = await joinWs(ctx.server.collabUrl, bob.token, roomId);
    expect(bobWs.joined.presences).toHaveLength(2);
    expect(bobWs.joined.you).toMatchObject({ userId: bob.user.id, role: "editor" });
    expect(bobWs.joined.you.sessionId).not.toBe(aliceWs.joined.you.sessionId);

    const joinEvent = await aliceWs.client.next<Extract<ServerToClientMessage, { type: "presence" }>>(
      (message) => message.type === "presence" && message.event === "join",
    );
    expect(joinEvent.presence.sessionId).toBe(bobWs.joined.you.sessionId);
    expect(joinEvent.presence.color).toBeTruthy();

    bobWs.client.close();
    const leaveEvent = await aliceWs.client.next<Extract<ServerToClientMessage, { type: "presence" }>>(
      (message) => message.type === "presence" && message.event === "leave",
    );
    expect(leaveEvent.presence.sessionId).toBe(bobWs.joined.you.sessionId);

    await delay(50);
    aliceWs.client.close();
  });

  it("broadcasts accepted ops and rejects stale versions with full snapshot", async () => {
    const aliceWs = await joinWs(ctx.server.collabUrl, alice.token, roomId);
    const bobWs = await joinWs(ctx.server.collabUrl, bob.token, roomId);

    const deltaA = diffStageMap(emptyStage, stageWithA);
    expect(deltaA).toBeTruthy();
    aliceWs.client.send({ type: "op", baseVersion: 0, delta: deltaA, opId: "op-1" });
    const opA = await aliceWs.client.next<OpMessage>((message) => message.type === "op");
    expect(opA).toMatchObject({ version: 1, from: alice.user.id, opId: "op-1", delta: deltaA });
    const bobOpA = await bobWs.client.next<OpMessage>((message) => message.type === "op");
    expect(bobOpA).toMatchObject({ version: 1, from: alice.user.id, opId: "op-1" });

    const snapshot = await joinRoom(ctx.server.collabUrl, bob.token, inviteCode);
    expect(snapshot.version).toBe(1);
    expect(snapshot.stage).toEqual(stageWithA);

    const staleDelta = diffStageMap(stageWithA, stageWithAB);
    bobWs.client.send({ type: "op", baseVersion: 0, delta: staleDelta, opId: "op-stale" });
    const reject = await bobWs.client.next<RejectMessage>((message) => message.type === "reject");
    expect(reject).toMatchObject({
      baseVersion: 0,
      serverVersion: 1,
      stage: stageWithA,
      tags: ["tag1"],
      references: { sections: {}, files: [] },
    });
    expect(reject.reason).toBeTruthy();

    await delay(100);
    expect(aliceWs.client.messages.filter((message) => message.type === "op")).toHaveLength(1);

    bobWs.client.send({ type: "op", baseVersion: 1, delta: { objects: "bad" }, opId: "op-invalid" });
    const invalidReject = await bobWs.client.next<RejectMessage>((message) => message.type === "reject");
    expect(invalidReject.stage).toBeUndefined();
    expect(invalidReject.serverVersion).toBe(1);
    expect(ctx.server.roomManager.getRoom(roomId)?.version).toBe(1);

    const deltaB = diffStageMap(stageWithA, stageWithAB);
    bobWs.client.send({ type: "op", baseVersion: 1, delta: deltaB, opId: "op-2" });
    const opB = await aliceWs.client.next<OpMessage>((message) => message.type === "op" && message.opId === "op-2");
    expect(opB).toMatchObject({ version: 2, from: bob.user.id, opId: "op-2" });
    const bobOpB = await bobWs.client.next<OpMessage>((message) => message.type === "op" && message.opId === "op-2");
    expect(bobOpB.version).toBe(2);
    expect(ctx.server.roomManager.getRoom(roomId)?.data.stage).toEqual(stageWithAB);

    aliceWs.client.close();
    bobWs.client.close();
    await delay(50);
  });

  it("rejects ops from viewers without leaking the snapshot", async () => {
    const charlie = await registerAndSignIn(ctx.server.apiUrl, "charlie@example.com", "Charlie");
    await joinRoom(ctx.server.collabUrl, charlie.token, inviteCode);
    const room = ctx.server.roomManager.getRoom(roomId);
    const member = room?.findMember(charlie.user.id);
    expect(member).toBeTruthy();
    if (member) member.role = "viewer";

    const charlieWs = await joinWs(ctx.server.collabUrl, charlie.token, roomId);
    expect(charlieWs.joined.you.role).toBe("viewer");

    const currentStage = room?.data.stage as StageMapDoc;
    const viewerDelta = diffStageMap(currentStage, { ...currentStage, order: [] });
    charlieWs.client.send({ type: "op", baseVersion: room!.version, delta: viewerDelta, opId: "viewer-op" });
    const reject = await charlieWs.client.next<RejectMessage>((message) => message.type === "reject");
    expect(reject.reason).toContain("只读");
    expect(reject.stage).toBeUndefined();
    expect(room?.version).toBe(2);

    charlieWs.client.close();
    await delay(50);
  });

  it("forwards cursors and cursor chats only to other connections", async () => {
    const aliceWs = await joinWs(ctx.server.collabUrl, alice.token, roomId);
    const bobWs = await joinWs(ctx.server.collabUrl, bob.token, roomId);

    aliceWs.client.send({ type: "cursor", x: 12.5, y: -3 });
    const cursor = await bobWs.client.next<Extract<ServerToClientMessage, { type: "cursor" }>>(
      (message) => message.type === "cursor",
    );
    expect(cursor).toEqual({
      type: "cursor",
      sessionId: aliceWs.joined.you.sessionId,
      x: 12.5,
      y: -3,
    });

    aliceWs.client.send({ type: "cursor", x: null, y: null });
    const cleared = await bobWs.client.next<Extract<ServerToClientMessage, { type: "cursor" }>>(
      (message) => message.type === "cursor" && message.x === null,
    );
    expect(cleared).toMatchObject({ sessionId: aliceWs.joined.you.sessionId, x: null, y: null });

    const longText = "x".repeat(300);
    aliceWs.client.send({ type: "cursor_chat", x: 1, y: 2, text: longText });
    const chat = await bobWs.client.next<Extract<ServerToClientMessage, { type: "cursor_chat" }>>(
      (message) => message.type === "cursor_chat",
    );
    expect(chat.text).toHaveLength(200);
    expect(chat).toMatchObject({ sessionId: aliceWs.joined.you.sessionId, x: 1, y: 2 });

    aliceWs.client.send({ type: "cursor_chat", x: null, y: null, text: "" });
    const chatCleared = await bobWs.client.next<Extract<ServerToClientMessage, { type: "cursor_chat" }>>(
      (message) => message.type === "cursor_chat" && message.x === null,
    );
    expect(chatCleared).toMatchObject({ x: null, y: null, text: "" });

    await delay(100);
    expect(aliceWs.client.messages.filter((message) => message.type === "cursor")).toHaveLength(0);
    expect(aliceWs.client.messages.filter((message) => message.type === "cursor_chat")).toHaveLength(0);

    aliceWs.client.close();
    bobWs.client.close();
    await delay(50);
  });

  it("gives same-account devices separate presences", async () => {
    const device1 = await joinWs(ctx.server.collabUrl, alice.token, roomId);
    const device2 = await joinWs(ctx.server.collabUrl, alice.token, roomId);
    expect(device1.joined.you.sessionId).not.toBe(device2.joined.you.sessionId);
    expect(device1.joined.you.color).not.toBe(device2.joined.you.color);

    const bobWs = await joinWs(ctx.server.collabUrl, bob.token, roomId);
    const alicePresences = bobWs.joined.presences.filter((presence) => presence.userId === alice.user.id);
    expect(alicePresences).toHaveLength(2);
    expect(new Set(alicePresences.map((presence) => presence.sessionId)).size).toBe(2);

    const joinEvent = await device1.client.next<Extract<ServerToClientMessage, { type: "presence" }>>(
      (message) => message.type === "presence" && message.event === "join",
    );
    expect(joinEvent.presence.sessionId).toBe(device2.joined.you.sessionId);

    device2.client.close();
    const leaveEvent = await bobWs.client.next<Extract<ServerToClientMessage, { type: "presence" }>>(
      (message) => message.type === "presence" && message.event === "leave",
    );
    expect(leaveEvent.presence.sessionId).toBe(device2.joined.you.sessionId);

    device1.client.close();
    bobWs.client.close();
    await delay(50);
  });

  it("rejects unauthenticated joins and ops before join", async () => {
    const stranger = await registerAndSignIn(ctx.server.apiUrl, "stranger@example.com", "Stranger");
    const strangerWs = await TestWsClient.connect(ctx.server.collabUrl, stranger.token);
    strangerWs.send({ type: "auth", token: stranger.token });
    await strangerWs.next((message) => message.type === "auth_ok");
    strangerWs.send({ type: "join", roomId });
    const error = await strangerWs.next((message) => message.type === "error");
    expect(error.type === "error" && error.message).toContain("不是该房间成员");
    expect(await strangerWs.waitClosed()).toBe(4003);

    const notJoined = await TestWsClient.connect(ctx.server.collabUrl, alice.token);
    notJoined.send({ type: "auth", token: alice.token });
    await notJoined.next((message) => message.type === "auth_ok");
    notJoined.send({ type: "op", baseVersion: 0, delta: {}, opId: "x" });
    const opError = await notJoined.next((message) => message.type === "error");
    expect(opError.type === "error" && opError.message).toContain("尚未加入房间");
    notJoined.send({ type: "join", roomId: "00000000-0000-4000-8000-000000000000" });
    await notJoined.waitClosed();
  });
});
