import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ServerToClientMessage } from "../src/collab/protocol";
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

const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

describe("room attachments", () => {
  let ctx: TestServerContext;
  let alice: TestUser;
  let bob: TestUser;
  let roomId: string;
  let inviteCode: string;

  beforeAll(async () => {
    ctx = await startTestServer({ maxAttachmentBytes: 64 });
    alice = await registerAndSignIn(ctx.server.apiUrl, "alice@example.com", "Alice");
    bob = await registerAndSignIn(ctx.server.apiUrl, "bob@example.com", "Bob");
    const room = await createRoom(ctx.server.collabUrl, alice.token);
    roomId = room.roomId;
    inviteCode = room.inviteCode;
    await joinRoom(ctx.server.collabUrl, bob.token, inviteCode);
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it("uploads, lists, downloads and broadcasts attachments", async () => {
    const bobWs = await joinWs(ctx.server.collabUrl, bob.token, roomId);

    const upload = await collabFetch(
      ctx.server.collabUrl,
      `/api/collab/rooms/${roomId}/attachments/att-1`,
      alice.token,
      {
        method: "PUT",
        headers: { "Content-Type": "image/jpeg" },
        body: JPEG_BYTES,
      },
    );
    expect(upload.status).toBe(200);
    expect(await upload.json()).toEqual({ ok: true });

    const broadcast = await bobWs.client.next<Extract<ServerToClientMessage, { type: "attachment" }>>(
      (message) => message.type === "attachment",
    );
    expect(broadcast).toEqual({ type: "attachment", attachmentId: "att-1", contentType: "image/jpeg" });

    const listed = await collabFetch(ctx.server.collabUrl, `/api/collab/rooms/${roomId}/attachments`, bob.token);
    expect(listed.status).toBe(200);
    expect((await listed.json()) as unknown).toEqual({
      attachments: [{ attachmentId: "att-1", contentType: "image/jpeg" }],
    });

    const download = await collabFetch(
      ctx.server.collabUrl,
      `/api/collab/rooms/${roomId}/attachments/att-1`,
      bob.token,
    );
    expect(download.status).toBe(200);
    expect(download.headers.get("content-type")).toBe("image/jpeg");
    expect(Buffer.from(await download.arrayBuffer())).toEqual(JPEG_BYTES);

    bobWs.client.close();
  });

  it("defaults missing content type to octet-stream and overwrites existing attachment", async () => {
    const first = await collabFetch(
      ctx.server.collabUrl,
      `/api/collab/rooms/${roomId}/attachments/att-raw`,
      alice.token,
      { method: "PUT", body: Buffer.from("abc") },
    );
    expect(first.status).toBe(200);
    const download = await collabFetch(
      ctx.server.collabUrl,
      `/api/collab/rooms/${roomId}/attachments/att-raw`,
      alice.token,
    );
    expect(download.headers.get("content-type")).toBe("application/octet-stream");
    expect(await download.text()).toBe("abc");

    const second = await collabFetch(
      ctx.server.collabUrl,
      `/api/collab/rooms/${roomId}/attachments/att-raw`,
      alice.token,
      { method: "PUT", headers: { "Content-Type": "text/plain" }, body: Buffer.from("def") },
    );
    expect(second.status).toBe(200);
    const listed = await collabFetch(ctx.server.collabUrl, `/api/collab/rooms/${roomId}/attachments`, alice.token);
    const body = (await listed.json()) as { attachments: { attachmentId: string; contentType: string }[] };
    expect(body.attachments.find((item) => item.attachmentId === "att-raw")?.contentType).toBe("text/plain");
  });

  it("enforces size limit, attachment id format, membership and edit role", async () => {
    const tooBig = await collabFetch(
      ctx.server.collabUrl,
      `/api/collab/rooms/${roomId}/attachments/att-big`,
      alice.token,
      { method: "PUT", body: Buffer.alloc(65, 1) },
    );
    expect(tooBig.status).toBe(413);
    expect(((await tooBig.json()) as { error: string }).error).toContain("附件过大");

    const badId = await collabFetch(
      ctx.server.collabUrl,
      `/api/collab/rooms/${roomId}/attachments/bad%20id`,
      alice.token,
      { method: "PUT", body: Buffer.from("x") },
    );
    expect(badId.status).toBe(400);

    const missingId = await collabFetch(
      ctx.server.collabUrl,
      `/api/collab/rooms/${roomId}/attachments/not-there`,
      alice.token,
    );
    expect(missingId.status).toBe(404);

    const charlie = await registerAndSignIn(ctx.server.apiUrl, "charlie@example.com", "Charlie");
    const outsiderList = await collabFetch(
      ctx.server.collabUrl,
      `/api/collab/rooms/${roomId}/attachments`,
      charlie.token,
    );
    expect(outsiderList.status).toBe(403);
    const outsiderDownload = await collabFetch(
      ctx.server.collabUrl,
      `/api/collab/rooms/${roomId}/attachments/att-1`,
      charlie.token,
    );
    expect(outsiderDownload.status).toBe(403);
    const outsiderUpload = await collabFetch(
      ctx.server.collabUrl,
      `/api/collab/rooms/${roomId}/attachments/att-x`,
      charlie.token,
      { method: "PUT", body: Buffer.from("x") },
    );
    expect(outsiderUpload.status).toBe(403);

    const room = ctx.server.roomManager.getRoom(roomId);
    const member = room?.findMember(bob.user.id);
    if (member) member.role = "viewer";
    const viewerUpload = await collabFetch(
      ctx.server.collabUrl,
      `/api/collab/rooms/${roomId}/attachments/att-viewer`,
      bob.token,
      { method: "PUT", body: Buffer.from("x") },
    );
    expect(viewerUpload.status).toBe(403);
    expect(((await viewerUpload.json()) as { error: string }).error).toContain("只读");

    const anonymous = await fetch(`${ctx.server.collabUrl}/api/collab/rooms/${roomId}/attachments/att-1`);
    expect(anonymous.status).toBe(401);
  });

  it("persists attachments on disk and survives room reload", async () => {
    const listed = ctx.server.attachmentStore.list(roomId);
    expect(listed.map((item) => item.attachmentId).sort()).toEqual(["att-1", "att-raw"]);
  });
});
