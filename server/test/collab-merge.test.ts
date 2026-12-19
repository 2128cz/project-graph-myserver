import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { diffStageMap } from "../src/rooms/stageMap";
import {
  collabFetch,
  createRoom,
  joinRoom,
  joinWs,
  registerAndSignIn,
  startTestServer,
  type TestServerContext,
  type TestUser,
} from "./helpers";

const NODE_ID = "11111111-1111-4111-8111-111111111111";

function initialStage() {
  return {
    objects: {
      [NODE_ID]: { _: "TextNode", uuid: NODE_ID, text: "base", location: { x: 0, y: 0 } },
    },
    order: [NODE_ID],
  };
}

function withText(text: string) {
  const stage = initialStage();
  stage.objects[NODE_ID] = { ...stage.objects[NODE_ID], text };
  return stage;
}

function withLocation(x: number) {
  const stage = initialStage();
  stage.objects[NODE_ID] = { ...stage.objects[NODE_ID], location: { x, y: 0 } };
  return stage;
}

async function apiFetch(apiUrl: string, pathname: string, token: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body && typeof init.body === "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return fetch(`${apiUrl}${pathname}`, { ...init, headers });
}

describe("orphan room claim and admin owner transfer", () => {
  let ctx: TestServerContext;
  let admin: TestUser;
  let alice: TestUser;
  let bob: TestUser;

  beforeAll(async () => {
    ctx = await startTestServer();
    admin = await registerAndSignIn(ctx.server.apiUrl, "admin@example.com", "Admin");
    alice = await registerAndSignIn(ctx.server.apiUrl, "alice@example.com", "Alice");
    bob = await registerAndSignIn(ctx.server.apiUrl, "bob@example.com", "Bob");
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it("auto-claims orphan rooms only when old owner is missing and email matches", async () => {
    const room = await createRoom(ctx.server.collabUrl, alice.token, initialStage());
    const live = ctx.server.roomManager.getRoom(room.roomId)!;
    live.data.ownerId = "ghost-owner-id";
    live.data.members = [{ userId: "ghost-owner-id", role: "owner", name: "Old", email: "ALICE@example.com" }];

    const response = await collabFetch(ctx.server.collabUrl, "/api/collab/rooms?scope=mine", alice.token);
    const body = (await response.json()) as { rooms: { roomId: string; ownerId: string }[] };
    expect(body.rooms.some((item) => item.roomId === room.roomId)).toBe(true);
    expect(live.data.ownerId).toBe(alice.user.id);
    expect(live.data.members).toHaveLength(1);
    expect(live.data.members[0]).toMatchObject({ userId: alice.user.id, role: "owner" });

    const otherRoom = await createRoom(ctx.server.collabUrl, bob.token, initialStage());
    const otherLive = ctx.server.roomManager.getRoom(otherRoom.roomId)!;
    otherLive.data.ownerId = "ghost-other";
    otherLive.data.members = [{ userId: "ghost-other", role: "owner", name: "Old", email: "someone@example.com" }];
    await collabFetch(ctx.server.collabUrl, "/api/collab/rooms?scope=mine", alice.token);
    expect(otherLive.data.ownerId).toBe("ghost-other");
  });

  it("does not claim when the recorded owner still exists", async () => {
    const room = await createRoom(ctx.server.collabUrl, alice.token, initialStage());
    const live = ctx.server.roomManager.getRoom(room.roomId)!;
    live.data.ownerId = bob.user.id;
    live.data.members = [{ userId: bob.user.id, role: "owner", name: "Bob", email: "alice@example.com" }];
    await collabFetch(ctx.server.collabUrl, "/api/collab/rooms?scope=mine", alice.token);
    expect(live.data.ownerId).toBe(bob.user.id);
  });

  it("lets admin transfer owner and blocks non-admins", async () => {
    const room = await createRoom(ctx.server.collabUrl, alice.token, initialStage());
    const denied = await apiFetch(ctx.server.apiUrl, `/api/admin/rooms/${room.roomId}/owner`, alice.token, {
      method: "POST",
      body: JSON.stringify({ userId: bob.user.id }),
    });
    expect(denied.status).toBe(403);

    const ok = await apiFetch(ctx.server.apiUrl, `/api/admin/rooms/${room.roomId}/owner`, admin.token, {
      method: "POST",
      body: JSON.stringify({ userId: bob.user.id }),
    });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { ownerId: string; members: { userId: string; role: string }[] };
    expect(body.ownerId).toBe(bob.user.id);
    expect(body.members.find((member) => member.userId === bob.user.id)?.role).toBe("owner");

    const aliceRead = await collabFetch(ctx.server.collabUrl, `/api/collab/rooms/${room.roomId}`, alice.token);
    expect(aliceRead.status).toBe(200);
    const bobRead = await collabFetch(ctx.server.collabUrl, `/api/collab/rooms/${room.roomId}`, bob.token);
    expect(bobRead.status).toBe(200);
    expect(((await bobRead.json()) as { you: { role: string } }).you.role).toBe("owner");
  });
});

describe("reconcile merge, priority and conflict resolution", () => {
  let ctx: TestServerContext;
  let alice: TestUser;
  let bob: TestUser;
  let charlie: TestUser;

  beforeAll(async () => {
    ctx = await startTestServer();
    await registerAndSignIn(ctx.server.apiUrl, "admin2@example.com", "Admin");
    alice = await registerAndSignIn(ctx.server.apiUrl, "alice2@example.com", "Alice");
    bob = await registerAndSignIn(ctx.server.apiUrl, "bob2@example.com", "Bob");
    charlie = await registerAndSignIn(ctx.server.apiUrl, "charlie2@example.com", "Charlie");
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  async function reconcile(
    token: string,
    roomId: string,
    payload: Record<string, unknown>,
  ): Promise<{ version: number; stage: ReturnType<typeof initialStage>; conflicts: any[]; changed: boolean }> {
    const response = await collabFetch(ctx.server.collabUrl, `/api/collab/rooms/${roomId}/reconcile`, token, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    expect(response.status).toBe(200);
    return (await response.json()) as {
      version: number;
      stage: ReturnType<typeof initialStage>;
      conflicts: any[];
      changed: boolean;
    };
  }

  it("merges non-conflicting offline edits and broadcasts version", async () => {
    const room = await createRoom(ctx.server.collabUrl, alice.token, initialStage());
    await joinRoom(ctx.server.collabUrl, bob.token, room.inviteCode);

    const first = await reconcile(alice.token, room.roomId, {
      baseVersion: 0,
      base: initialStage(),
      local: withText("alice"),
    });
    expect(first.changed).toBe(true);
    expect(first.version).toBe(1);
    expect(first.conflicts).toEqual([]);
    expect((first.stage.objects[NODE_ID] as { text: string }).text).toBe("alice");

    const second = await reconcile(bob.token, room.roomId, {
      baseVersion: 0,
      base: initialStage(),
      local: withLocation(42),
    });
    expect(second.version).toBe(2);
    expect(second.conflicts).toEqual([]);
    expect(second.stage.objects[NODE_ID]).toMatchObject({ text: "alice", location: { x: 42, y: 0 } });
  });

  it("applies owner > first-come priority and owner override", async () => {
    const room = await createRoom(ctx.server.collabUrl, alice.token, initialStage());
    await joinRoom(ctx.server.collabUrl, bob.token, room.inviteCode);
    await joinRoom(ctx.server.collabUrl, charlie.token, room.inviteCode);

    await reconcile(bob.token, room.roomId, { baseVersion: 0, base: initialStage(), local: withText("bob") });
    const ownerOver = await reconcile(alice.token, room.roomId, {
      baseVersion: 0,
      base: initialStage(),
      local: withText("alice"),
    });
    expect(ownerOver.conflicts).toEqual([]);
    expect((ownerOver.stage.objects[NODE_ID] as { text: string }).text).toBe("alice");

    const room2 = await createRoom(ctx.server.collabUrl, alice.token, initialStage());
    await joinRoom(ctx.server.collabUrl, bob.token, room2.inviteCode);
    await joinRoom(ctx.server.collabUrl, charlie.token, room2.inviteCode);
    await reconcile(bob.token, room2.roomId, { baseVersion: 0, base: initialStage(), local: withText("bob") });
    const charlieConflict = await reconcile(charlie.token, room2.roomId, {
      baseVersion: 0,
      base: initialStage(),
      local: withText("charlie"),
    });
    expect(charlieConflict.conflicts).toHaveLength(1);
    expect(charlieConflict.conflicts[0]).toMatchObject({ winner: "server", reason: "first-come" });

    const room3 = await createRoom(ctx.server.collabUrl, alice.token, initialStage());
    await joinRoom(ctx.server.collabUrl, bob.token, room3.inviteCode);
    await reconcile(alice.token, room3.roomId, { baseVersion: 0, base: initialStage(), local: withText("alice") });
    const bobOwnerConflict = await reconcile(bob.token, room3.roomId, {
      baseVersion: 0,
      base: initialStage(),
      local: withText("bob"),
    });
    expect(bobOwnerConflict.conflicts[0]).toMatchObject({ winner: "server", reason: "owner" });
  });

  it("uses minimal change chain when server field metadata is unavailable", async () => {
    const room = await createRoom(ctx.server.collabUrl, alice.token, initialStage());
    await joinRoom(ctx.server.collabUrl, bob.token, room.inviteCode);
    const live = ctx.server.roomManager.getRoom(room.roomId)!;
    live.data.stage = {
      objects: {
        [NODE_ID]: {
          _: "TextNode",
          uuid: NODE_ID,
          text: "server",
          location: { x: 99, y: 0 },
        },
      },
      order: [NODE_ID],
    };
    live.data.fieldMeta = {};
    live.data.version = 1;

    const localOnlyText = await reconcile(bob.token, room.roomId, {
      baseVersion: 1,
      base: initialStage(),
      local: withText("bob"),
    });
    expect(localOnlyText.conflicts).toEqual([]);
    expect(localOnlyText.stage.objects[NODE_ID]).toMatchObject({ text: "bob", location: { x: 99, y: 0 } });

    const baseAtTwo = localOnlyText.stage;
    const liveAgain = ctx.server.roomManager.getRoom(room.roomId)!;
    liveAgain.data.stage = {
      objects: {
        [NODE_ID]: {
          ...(baseAtTwo.objects[NODE_ID] as Record<string, unknown>),
          text: "server-again",
          location: { x: 120, y: 0 },
        },
      },
      order: [NODE_ID],
    };
    liveAgain.data.fieldMeta = {};
    const bigLocal = structuredClone(baseAtTwo) as {
      objects: Record<string, unknown>;
      order: string[];
    };
    bigLocal.objects[NODE_ID] = {
      ...(bigLocal.objects[NODE_ID] as Record<string, unknown>),
      text: "big-local",
      color: [1, 2, 3, 4],
      size: { x: 50, y: 60 },
    };
    const serverWinsMinimal = await reconcile(bob.token, room.roomId, {
      baseVersion: liveAgain.data.version,
      base: baseAtTwo,
      local: bigLocal,
    });
    expect(serverWinsMinimal.conflicts.find((item) => item.entityId === NODE_ID)).toMatchObject({
      winner: "server",
      reason: "minimal",
    });
  });

  it("resolves conflicts with stale version protection", async () => {
    const room = await createRoom(ctx.server.collabUrl, alice.token, initialStage());
    await joinRoom(ctx.server.collabUrl, bob.token, room.inviteCode);
    await reconcile(alice.token, room.roomId, { baseVersion: 0, base: initialStage(), local: withText("alice") });
    const stale = await collabFetch(ctx.server.collabUrl, `/api/collab/rooms/${room.roomId}/conflicts/resolve`, bob.token, {
      method: "POST",
      body: JSON.stringify({
        expectedVersion: 0,
        decisions: [{ key: `${NODE_ID}/text`, entityId: NODE_ID, path: `${NODE_ID}/text`, choice: "local", value: "bob" }],
      }),
    });
    expect(stale.status).toBe(200);
    const staleBody = (await stale.json()) as { ok: boolean; reason: string };
    expect(staleBody).toMatchObject({ ok: false, reason: "stale" });

    const latest = await collabFetch(ctx.server.collabUrl, `/api/collab/rooms/${room.roomId}`, bob.token);
    const roomBody = (await latest.json()) as { version: number };
    const resolved = await collabFetch(ctx.server.collabUrl, `/api/collab/rooms/${room.roomId}/conflicts/resolve`, bob.token, {
      method: "POST",
      body: JSON.stringify({
        expectedVersion: roomBody.version,
        decisions: [{ key: `${NODE_ID}/text`, entityId: NODE_ID, path: `${NODE_ID}/text`, choice: "local", value: "bob" }],
      }),
    });
    expect(resolved.status).toBe(200);
    const resolvedBody = (await resolved.json()) as {
      ok: boolean;
      version: number;
      stage: ReturnType<typeof initialStage>;
      changed: boolean;
    };
    expect(resolvedBody.ok).toBe(true);
    expect(resolvedBody.changed).toBe(true);
    expect(resolvedBody.version).toBeGreaterThan(roomBody.version);
    expect((resolvedBody.stage.objects[NODE_ID] as { text: string }).text).toBe("bob");
  });
});

describe("element locks over websocket", () => {
  let ctx: TestServerContext;
  let alice: TestUser;
  let bob: TestUser;

  beforeAll(async () => {
    ctx = await startTestServer();
    await registerAndSignIn(ctx.server.apiUrl, "admin3@example.com", "Admin");
    alice = await registerAndSignIn(ctx.server.apiUrl, "alice3@example.com", "Alice");
    bob = await registerAndSignIn(ctx.server.apiUrl, "bob3@example.com", "Bob");
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it("denies other sessions, rejects locked ops, and allows after release", async () => {
    const room = await createRoom(ctx.server.collabUrl, alice.token, initialStage());
    await joinRoom(ctx.server.collabUrl, bob.token, room.inviteCode);
    const a = await joinWs(ctx.server.collabUrl, alice.token, room.roomId);
    const b = await joinWs(ctx.server.collabUrl, bob.token, room.roomId);

    a.client.send({ type: "lock_acquire", objectIds: [NODE_ID], requestId: "r1" });
    const grantA = await a.client.next<any>((m) => m.type === "lock_result" && m.requestId === "r1");
    expect(grantA.granted).toContain(NODE_ID);

    b.client.send({ type: "lock_acquire", objectIds: [NODE_ID], requestId: "r2" });
    const denyB = await b.client.next<any>((m) => m.type === "lock_result" && m.requestId === "r2");
    expect(denyB.granted).toEqual([]);
    expect(denyB.denied[0]).toMatchObject({ objectId: NODE_ID });

    const delta = diffStageMap(initialStage(), withText("bob"));
    b.client.send({ type: "op", baseVersion: 0, delta, opId: "op-bob" });
    const rejected = await b.client.next<any>((m) => m.type === "reject" && m.reasonKind === "locked");
    expect(rejected.reasonKind).toBe("locked");

    const lockedReconcile = await collabFetch(ctx.server.collabUrl, `/api/collab/rooms/${room.roomId}/reconcile`, bob.token, {
      method: "POST",
      body: JSON.stringify({ baseVersion: 0, base: initialStage(), local: withText("bob"), sessionId: "other-session" }),
    });
    expect(lockedReconcile.status).toBe(200);
    const lockedBody = (await lockedReconcile.json()) as {
      changed: boolean;
      conflicts: { entityId: string; kind: string; reason?: string }[];
      stage: ReturnType<typeof initialStage>;
    };
    expect(lockedBody.changed).toBe(false);
    expect(lockedBody.conflicts[0]).toMatchObject({ entityId: NODE_ID, kind: "locked", reason: "locked" });
    expect((lockedBody.stage.objects[NODE_ID] as { text: string }).text).toBe("base");

    a.client.send({ type: "lock_release", objectIds: [NODE_ID] });
    await new Promise((resolve) => setTimeout(resolve, 50));
    b.client.send({ type: "lock_acquire", objectIds: [NODE_ID], requestId: "r3" });
    const grantB = await b.client.next<any>((m) => m.type === "lock_result" && m.requestId === "r3");
    expect(grantB.granted).toContain(NODE_ID);

    a.client.close();
    b.client.close();
  });
});
