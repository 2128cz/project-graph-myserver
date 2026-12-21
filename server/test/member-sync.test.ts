import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ServerToClientMessage } from "../src/collab/protocol";
import {
  collabFetch,
  joinRoom,
  joinWs,
  registerAndSignIn,
  startTestServer,
  type TestServerContext,
  type TestUser,
} from "./helpers";

async function createRoomWithSettings(
  collabUrl: string,
  token: string,
  settings: Record<string, unknown> = {},
): Promise<{ roomId: string; inviteCode: string }> {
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
  return (await response.json()) as { roomId: string; inviteCode: string };
}

function makeOrphanRoom(
  ctx: TestServerContext,
  roomId: string,
  ownerEmail: string,
  keeperUserId: string,
): ReturnType<TestServerContext["server"]["roomManager"]["getRoom"]> {
  const live = ctx.server.roomManager.getRoom(roomId);
  if (!live) throw new Error("room not found");
  const keeper = live.findMember(keeperUserId);
  live.data.ownerId = "ghost-owner-id";
  live.data.members = [
    { userId: "ghost-owner-id", role: "owner", name: "Old Owner", email: ownerEmail },
    ...(keeper ? [keeper] : []),
  ];
  return live;
}

describe("member role and profile sync", () => {
  let ctx: TestServerContext;
  let admin: TestUser;
  let alice: TestUser;
  let bob: TestUser;

  beforeAll(async () => {
    ctx = await startTestServer();
    admin = await registerAndSignIn(ctx.server.apiUrl, "sync-admin@example.com", "Admin");
    alice = await registerAndSignIn(ctx.server.apiUrl, "sync-alice@example.com", "Alice");
    bob = await registerAndSignIn(ctx.server.apiUrl, "sync-bob@example.com", "Bob");
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it("syncs online presence and broadcasts when my rooms claims an orphan room", async () => {
    const room = await createRoomWithSettings(ctx.server.collabUrl, alice.token, {
      defaultRole: "viewer",
      editPolicy: "invite",
    });
    const joined = await joinRoom(ctx.server.collabUrl, bob.token, room.inviteCode);
    expect(joined.you.role).toBe("viewer");

    const ws = await joinWs(ctx.server.collabUrl, bob.token, room.roomId);
    expect(ws.joined.you.role).toBe("viewer");

    const live = makeOrphanRoom(ctx, room.roomId, bob.user.email.toUpperCase(), bob.user.id);
    if (!live) throw new Error("room not found");

    const response = await collabFetch(ctx.server.collabUrl, "/api/collab/rooms?scope=mine", bob.token);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { rooms: { roomId: string; ownerId: string }[] };
    expect(body.rooms.some((item) => item.roomId === room.roomId)).toBe(true);
    expect(live.data.ownerId).toBe(bob.user.id);
    expect(live.findMember(bob.user.id)).toMatchObject({ role: "owner", email: bob.user.email });

    const memberUpdate = await ws.client.next<Extract<ServerToClientMessage, { type: "member_update" }>>(
      (message) => message.type === "member_update" && message.member.userId === bob.user.id,
    );
    expect(memberUpdate.member.role).toBe("owner");

    const roomUpdate = await ws.client.next<Extract<ServerToClientMessage, { type: "room_update" }>>(
      (message) => message.type === "room_update" && message.room.ownerId === bob.user.id,
    );
    expect(roomUpdate.room.ownerId).toBe(bob.user.id);

    const presence = ctx.server.registry.list(room.roomId).find((item) => item.userId === bob.user.id);
    expect(presence).toMatchObject({ role: "owner", name: bob.user.name, email: bob.user.email });
    ws.client.close();
  });

  it("syncs online presence when joining claims an orphan room", async () => {
    const room = await createRoomWithSettings(ctx.server.collabUrl, alice.token, {
      defaultRole: "viewer",
      editPolicy: "invite",
    });
    await joinRoom(ctx.server.collabUrl, bob.token, room.inviteCode);
    const ws = await joinWs(ctx.server.collabUrl, bob.token, room.roomId);
    expect(ws.joined.you.role).toBe("viewer");

    const live = makeOrphanRoom(ctx, room.roomId, bob.user.email, bob.user.id);
    if (!live) throw new Error("room not found");

    const response = await collabFetch(ctx.server.collabUrl, "/api/collab/rooms/join", bob.token, {
      method: "POST",
      body: JSON.stringify({ roomId: room.roomId }),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { you: { role: string } };
    expect(body.you.role).toBe("owner");
    expect(live.data.ownerId).toBe(bob.user.id);

    const memberUpdate = await ws.client.next<Extract<ServerToClientMessage, { type: "member_update" }>>(
      (message) => message.type === "member_update" && message.member.userId === bob.user.id,
    );
    expect(memberUpdate.member.role).toBe("owner");

    const presence = ctx.server.registry.list(room.roomId).find((item) => item.userId === bob.user.id);
    expect(presence?.role).toBe("owner");
    ws.client.close();
  });

  it("syncs online presence when joining updates member profile", async () => {
    const room = await createRoomWithSettings(ctx.server.collabUrl, alice.token);
    await joinRoom(ctx.server.collabUrl, bob.token, room.inviteCode);
    const ws = await joinWs(ctx.server.collabUrl, bob.token, room.roomId);
    expect(ws.joined.you.name).toBe("Bob");

    const live = ctx.server.roomManager.getRoom(room.roomId)!;
    const member = live.findMember(bob.user.id)!;
    member.name = "Stale Bob";
    member.email = "stale@example.com";

    const response = await collabFetch(ctx.server.collabUrl, "/api/collab/rooms/join", bob.token, {
      method: "POST",
      body: JSON.stringify({ inviteCode: room.inviteCode }),
    });
    expect(response.status).toBe(200);

    const memberUpdate = await ws.client.next<Extract<ServerToClientMessage, { type: "member_update" }>>(
      (message) =>
        message.type === "member_update" && message.member.userId === bob.user.id && message.member.name === "Bob",
    );
    expect(memberUpdate.member.email).toBe(bob.user.email);

    const presence = ctx.server.registry.list(room.roomId).find((item) => item.userId === bob.user.id);
    expect(presence).toMatchObject({ name: "Bob", email: bob.user.email });
    ws.client.close();
  });

  it("admin owner transfer syncs both online presences and broadcasts member updates", async () => {
    const room = await createRoomWithSettings(ctx.server.collabUrl, alice.token);
    await joinRoom(ctx.server.collabUrl, bob.token, room.inviteCode);

    const live = ctx.server.roomManager.getRoom(room.roomId)!;
    const bobMember = live.findMember(bob.user.id)!;
    bobMember.name = "Stale Bob";
    bobMember.email = "stale@example.com";

    const aliceWs = await joinWs(ctx.server.collabUrl, alice.token, room.roomId);
    const bobWs = await joinWs(ctx.server.collabUrl, bob.token, room.roomId);
    expect(bobWs.joined.you.name).toBe("Stale Bob");

    const response = await fetch(`${ctx.server.apiUrl}/api/admin/rooms/${room.roomId}/owner`, {
      method: "POST",
      headers: { Authorization: `Bearer ${admin.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ userId: bob.user.id }),
    });
    expect(response.status).toBe(200);

    const aliceUpdate = await aliceWs.client.next<Extract<ServerToClientMessage, { type: "member_update" }>>(
      (message) => message.type === "member_update" && message.member.userId === alice.user.id,
    );
    expect(aliceUpdate.member.role).toBe("editor");

    const bobUpdate = await bobWs.client.next<Extract<ServerToClientMessage, { type: "member_update" }>>(
      (message) => message.type === "member_update" && message.member.userId === bob.user.id,
    );
    expect(bobUpdate.member).toMatchObject({ role: "owner", name: "Bob", email: bob.user.email });

    const presences = ctx.server.registry.list(room.roomId);
    expect(presences.find((item) => item.userId === alice.user.id)?.role).toBe("editor");
    expect(presences.find((item) => item.userId === bob.user.id)).toMatchObject({
      role: "owner",
      name: "Bob",
      email: bob.user.email,
    });

    aliceWs.client.close();
    bobWs.client.close();
  });
});
