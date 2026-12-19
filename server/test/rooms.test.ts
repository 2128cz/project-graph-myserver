import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  collabFetch,
  createRoom,
  joinRoom,
  registerAndSignIn,
  startTestServer,
  type TestServerContext,
  type TestUser,
} from "./helpers";

const NODE_ID = "11111111-1111-4111-8111-111111111111";
const initialStage = {
  objects: {
    [NODE_ID]: { _: "TextNode", uuid: NODE_ID, text: "hello" },
  },
  order: [NODE_ID],
};

describe("collab room HTTP API", () => {
  let ctx: TestServerContext;
  let alice: TestUser;
  let bob: TestUser;

  beforeAll(async () => {
    ctx = await startTestServer();
    alice = await registerAndSignIn(ctx.server.apiUrl, "alice@example.com", "Alice");
    bob = await registerAndSignIn(ctx.server.apiUrl, "bob@example.com", "Bob");
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it("creates a room with the creator as owner", async () => {
    const room = await createRoom(ctx.server.collabUrl, alice.token, initialStage);
    expect(room.roomId).toMatch(/^[0-9a-f-]{36}$/);
    expect(room.inviteCode).toMatch(/^[A-Z2-9]{8}$/);
    expect(room.version).toBe(0);
    expect(room.stage).toEqual(initialStage);
    expect(room.tags).toEqual(["tag1"]);
    expect(room.references).toEqual({ sections: {}, files: [] });
    expect(room.members).toEqual([
      { userId: alice.user.id, role: "owner", name: "Alice", email: "alice@example.com" },
    ]);
  });

  it("joins by invite code ignoring case and whitespace", async () => {
    const room = await createRoom(ctx.server.collabUrl, alice.token, initialStage);
    const joined = await joinRoom(ctx.server.collabUrl, bob.token, `  ${room.inviteCode.toLowerCase()} `);
    expect(joined.roomId).toBe(room.roomId);
    expect(joined.inviteCode).toBe(room.inviteCode);
    expect(joined.you).toEqual({
      userId: bob.user.id,
      role: "editor",
      name: "Bob",
      email: "bob@example.com",
    });
    expect(joined.members.map((member) => member.userId).sort()).toEqual([alice.user.id, bob.user.id].sort());

    const joinedAgain = await joinRoom(ctx.server.collabUrl, bob.token, room.inviteCode);
    expect(joinedAgain.you.role).toBe("editor");
    expect(joinedAgain.members).toHaveLength(2);
  });

  it("rejects invalid invite codes and malformed requests", async () => {
    const missing = await collabFetch(ctx.server.collabUrl, "/api/collab/rooms/join", bob.token, {
      method: "POST",
      body: JSON.stringify({ inviteCode: "NOTEXIST" }),
    });
    expect(missing.status).toBe(404);
    expect(((await missing.json()) as { error: string }).error).toContain("邀请码");

    const badCreate = await collabFetch(ctx.server.collabUrl, "/api/collab/rooms", alice.token, {
      method: "POST",
      body: JSON.stringify({ stage: { objects: {}, order: "bad" }, tags: [], references: { sections: {}, files: [] } }),
    });
    expect(badCreate.status).toBe(400);

    const badJoin = await collabFetch(ctx.server.collabUrl, "/api/collab/rooms/join", bob.token, {
      method: "POST",
      body: JSON.stringify({}),
    });
    expect(badJoin.status).toBe(400);
  });

  it("rejects attachment listing for non-members", async () => {
    const charlie = await registerAndSignIn(ctx.server.apiUrl, "charlie@example.com", "Charlie");
    const room = await createRoom(ctx.server.collabUrl, alice.token, initialStage);
    const response = await collabFetch(
      ctx.server.collabUrl,
      `/api/collab/rooms/${room.roomId}/attachments`,
      charlie.token,
    );
    expect(response.status).toBe(403);
    expect(((await response.json()) as { error: string }).error).toContain("不是该房间成员");
  });
});
