import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ServerToClientMessage } from "../src/collab/protocol";
import {
  collabFetch,
  createRoom,
  registerAndSignIn,
  startTestServer,
  TestWsClient,
  type TestServerContext,
  type TestUser,
} from "./helpers";

interface AdvancedRoom {
  roomId: string;
  inviteCode: string;
  roomCode: string;
  version: number;
  you?: { role: string };
  members: { userId: string; role: string }[];
}

async function createAdvancedRoom(
  collabUrl: string,
  token: string,
  settings: Record<string, unknown>,
): Promise<AdvancedRoom> {
  const response = await collabFetch(collabUrl, "/api/collab/rooms", token, {
    method: "POST",
    body: JSON.stringify({
      stage: { objects: {}, order: [] },
      tags: [],
      references: { sections: {}, files: [] },
      ...settings,
    }),
  });
  if (!response.ok) throw new Error(`createRoom failed: ${response.status} ${await response.text()}`);
  return (await response.json()) as AdvancedRoom;
}

describe("room settings, discoverability, read-only and edit requests", () => {
  let ctx: TestServerContext;
  let owner: TestUser;
  let visitor: TestUser;

  beforeAll(async () => {
    ctx = await startTestServer();
    owner = await registerAndSignIn(ctx.server.apiUrl, "owner@example.com", "Owner");
    visitor = await registerAndSignIn(ctx.server.apiUrl, "visitor@example.com", "Visitor");
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it("creates a listed room with room code, password and request-based edits", async () => {
    const room = await createAdvancedRoom(ctx.server.collabUrl, owner.token, {
      title: "公开画布",
      roomCode: "OpenRoom",
      listed: true,
      inviteRequired: true,
      password: "room-secret",
      defaultRole: "viewer",
      editPolicy: "request",
    });
    expect(room.roomCode).toBe("openroom");
    expect(room.you?.role).toBe("owner");

    const duplicate = await collabFetch(ctx.server.collabUrl, "/api/collab/rooms", owner.token, {
      method: "POST",
      body: JSON.stringify({
        stage: { objects: {}, order: [] },
        tags: [],
        references: { sections: {}, files: [] },
        roomCode: "openroom",
      }),
    });
    expect(duplicate.status).toBe(409);

    const publicList = (await (await fetch(`${ctx.server.apiUrl}/api/public/rooms`)).json()) as {
      rooms: { roomId: string; roomCode: string; ownerName: string; members?: unknown[] }[];
    };
    const listed = publicList.rooms.find((item) => item.roomId === room.roomId);
    expect(listed?.roomCode).toBe("openroom");
    expect(listed?.ownerName).toBe("Owner");
    expect(listed?.members).toBeUndefined();

    const wrongPassword = await collabFetch(ctx.server.collabUrl, "/api/collab/rooms/join", visitor.token, {
      method: "POST",
      body: JSON.stringify({ roomCode: "openroom", password: "wrong" }),
    });
    expect(wrongPassword.status).toBe(403);

    const joined = await collabFetch(ctx.server.collabUrl, "/api/collab/rooms/join", visitor.token, {
      method: "POST",
      body: JSON.stringify({ roomCode: "openroom", password: "room-secret" }),
    });
    expect(joined.status).toBe(200);
    const joinedBody = (await joined.json()) as AdvancedRoom;
    expect(joinedBody.you?.role).toBe("viewer");

    const joinedList = (await (
      await collabFetch(ctx.server.collabUrl, "/api/collab/rooms?scope=joined", visitor.token)
    ).json()) as { rooms: { roomId: string }[] };
    expect(joinedList.rooms.some((item) => item.roomId === room.roomId)).toBe(true);

    const editorWs = await joinRoomWs(ctx.server.collabUrl, owner.token, room.roomId);
    const viewerWs = await joinRoomWs(ctx.server.collabUrl, visitor.token, room.roomId);

    viewerWs.send({
      type: "op",
      baseVersion: 0,
      delta: [],
      opId: "viewer-op-1",
    });
    const reject = await viewerWs.next<Extract<ServerToClientMessage, { type: "reject" }>>(
      (message) => message.type === "reject",
    );
    expect(reject.reason).toContain("只读");

    const requestResponse = await collabFetch(
      ctx.server.collabUrl,
      `/api/collab/rooms/${room.roomId}/edit-requests`,
      visitor.token,
      { method: "POST", body: JSON.stringify({ message: "我想一起编辑" }) },
    );
    expect(requestResponse.status).toBe(200);
    const requestBody = (await requestResponse.json()) as { request: { id: string; status: string } };
    expect(requestBody.request.status).toBe("pending");
    const notified = await editorWs.next<Extract<ServerToClientMessage, { type: "edit_request" }>>(
      (message) => message.type === "edit_request",
    );
    expect(notified.request.userId).toBe(visitor.user.id);

    const resolved = await collabFetch(
      ctx.server.collabUrl,
      `/api/collab/rooms/${room.roomId}/edit-requests/${requestBody.request.id}/resolve`,
      owner.token,
      { method: "POST", body: JSON.stringify({ approve: true }) },
    );
    expect(resolved.status).toBe(200);
    const roleUpdate = await viewerWs.next<Extract<ServerToClientMessage, { type: "member_update" }>>(
      (message) => message.type === "member_update",
    );
    expect(roleUpdate.member.role).toBe("editor");

    const patch = await collabFetch(ctx.server.collabUrl, `/api/collab/rooms/${room.roomId}`, owner.token, {
      method: "PATCH",
      body: JSON.stringify({ title: "改名后的画布", listed: false }),
    });
    expect(patch.status).toBe(200);
    const roomUpdate = await editorWs.next<Extract<ServerToClientMessage, { type: "room_update" }>>(
      (message) => message.type === "room_update",
    );
    expect(roomUpdate.room.title).toBe("改名后的画布");
    expect(roomUpdate.room.listed).toBe(false);

    editorWs.close();
    await delay(50);
    visitorStillOpen(viewerWs);
    viewerWs.close();
    void room;
  });

  it("supports chat, viewport, view invites and survives owner disconnect", async () => {
    const room = await createAdvancedRoom(ctx.server.collabUrl, owner.token, {
      title: "聊天房间",
      roomCode: "chatroom",
      listed: true,
      inviteRequired: true,
      defaultRole: "editor",
      editPolicy: "open",
    });
    const joinResponse = await collabFetch(ctx.server.collabUrl, "/api/collab/rooms/join", visitor.token, {
      method: "POST",
      body: JSON.stringify({ roomCode: "chatroom" }),
    });
    expect(joinResponse.status).toBe(200);

    const ownerWs = await joinRoomWs(ctx.server.collabUrl, owner.token, room.roomId);
    const visitorWs = await joinRoomWs(ctx.server.collabUrl, visitor.token, room.roomId);

    visitorWs.send({ type: "chat", text: "大家好" });
    const chat = await ownerWs.next<Extract<ServerToClientMessage, { type: "chat" }>>(
      (message) => message.type === "chat",
    );
    expect(chat.message.text).toBe("大家好");
    expect(chat.message.name).toBe("Visitor");

    visitorWs.send({ type: "viewport", x: 100, y: -50, scale: 1.5 });
    const viewport = await ownerWs.next<Extract<ServerToClientMessage, { type: "viewport" }>>(
      (message) => message.type === "viewport",
    );
    expect(viewport).toMatchObject({ x: 100, y: -50, scale: 1.5 });
    expect(viewport.sessionId).toBe(visitorWs.sessionIdForTest());

    visitorWs.send({ type: "view_invite", targetSessionId: null });
    const invite = await ownerWs.next<Extract<ServerToClientMessage, { type: "view_invite" }>>(
      (message) => message.type === "view_invite",
    );
    expect(invite.sessionId).toBe(visitorWs.sessionIdForTest());

    ownerWs.close();
    await delay(50);
    visitorStillOpen(visitorWs);

    const historyResponse = await collabFetch(
      ctx.server.collabUrl,
      `/api/collab/rooms/${room.roomId}/chat`,
      visitor.token,
    );
    expect(historyResponse.status).toBe(200);
    const history = (await historyResponse.json()) as { messages: { text: string }[] };
    expect(history.messages.some((message) => message.text === "大家好")).toBe(true);

    visitorWs.close();
  });

  it("keeps invite-required unlisted rooms protected by invite code", async () => {
    const room = await createAdvancedRoom(ctx.server.collabUrl, owner.token, {
      title: "私密画布",
      roomCode: "privateroom",
      listed: false,
      inviteRequired: true,
    });
    const joined = await collabFetch(ctx.server.collabUrl, "/api/collab/rooms/join", visitor.token, {
      method: "POST",
      body: JSON.stringify({ roomCode: "privateroom" }),
    });
    expect(joined.status).toBe(403);

    const list = await collabFetch(ctx.server.collabUrl, "/api/collab/rooms?scope=public", visitor.token);
    const listBody = (await list.json()) as { rooms: { roomId: string }[] };
    expect(listBody.rooms.some((item) => item.roomId === room.roomId)).toBe(false);

    const byInvite = await collabFetch(ctx.server.collabUrl, "/api/collab/rooms/join", visitor.token, {
      method: "POST",
      body: JSON.stringify({ inviteCode: room.inviteCode }),
    });
    expect(byInvite.status).toBe(200);
  });
});

async function joinRoomWs(collabUrl: string, token: string, roomId: string) {
  const client = await TestWsClient.connect(collabUrl, token);
  client.send({ type: "auth", token });
  await client.next((message) => message.type === "auth_ok");
  client.send({ type: "join", roomId });
  const joined = await client.next<Extract<ServerToClientMessage, { type: "joined" }>>(
    (message) => message.type === "joined",
  );
  (client as unknown as { _sessionId?: string })._sessionId = joined.you.sessionId;
  return client;
}

function visitorStillOpen(client: TestWsClient): void {
  expect(client.closed).toBe(false);
}

async function delay(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

declare module "./helpers" {
  interface TestWsClient {
    sessionIdForTest(): string;
  }
}

TestWsClient.prototype.sessionIdForTest = function sessionIdForTest(this: TestWsClient): string {
  return (this as unknown as { _sessionId?: string })._sessionId ?? "";
};

void createRoom;
