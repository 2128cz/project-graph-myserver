import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  collabFetch,
  joinRoom,
  joinWs,
  registerAndSignIn,
  startTestServer,
  type TestServerContext,
  type TestUser,
} from "./helpers";

async function portalFetch(apiUrl: string, pathname: string, token: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body && typeof init.body === "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return fetch(`${apiUrl}${pathname}`, { ...init, headers });
}

describe("user portal, canvas management and server backups", () => {
  let ctx: TestServerContext;
  let owner: TestUser;
  let visitor: TestUser;
  let roomId: string;

  beforeAll(async () => {
    ctx = await startTestServer();
    owner = await registerAndSignIn(ctx.server.apiUrl, "portal-owner@example.com", "Portal Owner");
    visitor = await registerAndSignIn(ctx.server.apiUrl, "portal-visitor@example.com", "Portal Visitor");
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it("serves the login portal with downloads, public rooms and admin links", async () => {
    const page = await fetch(`${ctx.server.apiUrl}/`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('id="loginForm"');
    expect(html).toContain('id="registerForm"');
    expect(html).toContain("/api/user/rooms");
    expect(html).toContain("立即备份");
    expect(html).toContain("/downloads/");
    expect(html).toContain("download-latest");
    expect(html).toContain("download-history");
    expect(html).toContain("版本介绍");
    expect(html).toContain("历史版本");
    const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1] || "";
    expect(script).not.toBe("");
    expect(() => new Function(script)).not.toThrow();
    expect(script).toContain("refreshPortalTab");
    expect(script).toContain("loadAdminTab");
    expect(script).toContain('cache: "no-store"');
    expect(html).toContain("/admin");
    expect(html).toContain("/register");
    expect(html).toContain("https://github.com/2128cz/project-graph");
    expect(html).toContain("https://github.com/2128cz/project-graph-myserver");
    expect(html).toContain("github-link");
    expect(html).toContain("github-icon");
  });

  it("serves a public downloads page without requiring login", async () => {
    const page = await fetch(`${ctx.server.apiUrl}/downloads`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("publicDownloadsOnly");
    expect(html).toContain("showPublicDownloads");
    expect(html).toContain("客户端下载");
    const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1] || "";
    expect(script).not.toBe("");
    expect(() => new Function(script)).not.toThrow();
  });

  it("serves the same unified auth shell for admin and register routes", async () => {
    for (const pathname of ["/admin", "/register"]) {
      const response = await fetch(`${ctx.server.apiUrl}${pathname}`);
      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).toContain('id="loginForm"');
      expect(html).toContain('id="registerForm"');
      expect(html).not.toContain("管理后台登录");
    }
  });

  it("requires authentication and ownership for user endpoints", async () => {
    const anonymousMe = await portalFetch(ctx.server.apiUrl, "/api/user/me", "");
    expect(anonymousMe.status).toBe(401);
    const anonymousRooms = await portalFetch(ctx.server.apiUrl, "/api/user/rooms", "");
    expect(anonymousRooms.status).toBe(401);

    const createResponse = await collabFetch(ctx.server.collabUrl, "/api/collab/rooms", owner.token, {
      method: "POST",
      body: JSON.stringify({
        stage: { objects: {}, order: [] },
        tags: [],
        references: { sections: {}, files: [] },
        title: "Owner Canvas",
        roomCode: "portal-room",
        listed: true,
      }),
    });
    expect(createResponse.status).toBe(200);
    const created = (await createResponse.json()) as { roomId: string; inviteCode: string };
    roomId = created.roomId;
    await joinRoom(ctx.server.collabUrl, visitor.token, created.inviteCode);

    const ownerMe = await portalFetch(ctx.server.apiUrl, "/api/user/me", owner.token);
    expect(ownerMe.status).toBe(200);
    const ownerMeBody = (await ownerMe.json()) as { isAdmin: boolean; meta: { role: string } };
    expect(ownerMeBody.isAdmin).toBe(true);
    expect(ownerMeBody.meta.role).toBe("superadmin");

    const visitorMe = await portalFetch(ctx.server.apiUrl, "/api/user/me", visitor.token);
    const visitorMeBody = (await visitorMe.json()) as { isAdmin: boolean; meta: { role: string } };
    expect(visitorMeBody.isAdmin).toBe(false);
    expect(visitorMeBody.meta.role).toBe("user");

    const visitorRooms = await portalFetch(ctx.server.apiUrl, "/api/user/rooms", visitor.token);
    const visitorRoomsBody = (await visitorRooms.json()) as { rooms: unknown[] };
    expect(visitorRoomsBody.rooms).toHaveLength(0);

    const forbiddenList = await portalFetch(
      ctx.server.apiUrl,
      `/api/user/rooms/${roomId}/backups`,
      visitor.token,
    );
    expect(forbiddenList.status).toBe(403);

    const forbiddenBackup = await portalFetch(
      ctx.server.apiUrl,
      `/api/user/rooms/${roomId}/backups`,
      visitor.token,
      { method: "POST" },
    );
    expect(forbiddenBackup.status).toBe(403);

    const forbiddenPatch = await portalFetch(ctx.server.apiUrl, `/api/user/rooms/${roomId}`, visitor.token, {
      method: "PATCH",
      body: JSON.stringify({ title: "Hacked" }),
    });
    expect(forbiddenPatch.status).toBe(403);

    const forbiddenDelete = await portalFetch(ctx.server.apiUrl, `/api/user/rooms/${roomId}`, visitor.token, {
      method: "DELETE",
    });
    expect(forbiddenDelete.status).toBe(403);

    for (const pathname of ["/api/admin/stats", "/api/admin/users", "/api/admin/rooms", "/api/admin/releases"]) {
      const denied = await portalFetch(ctx.server.apiUrl, pathname, visitor.token);
      expect(denied.status).toBe(403);
    }
  });

  it("lists owned canvases with owner, members, online presences and update date", async () => {
    const { client } = await joinWs(ctx.server.collabUrl, visitor.token, roomId);
    const response = await portalFetch(ctx.server.apiUrl, "/api/user/rooms", owner.token);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      rooms: {
        roomId: string;
        title: string;
        ownerName: string;
        members: { userId: string; role: string }[];
        presences: { userId: string }[];
        onlineCount: number;
        updatedAt: number;
        backups: unknown[];
        totalBytes: number;
      }[];
    };
    const room = body.rooms.find((item) => item.roomId === roomId);
    expect(room?.title).toBe("Owner Canvas");
    expect(room?.ownerName).toBe("Portal Owner");
    expect(room?.members).toHaveLength(2);
    expect(room?.onlineCount).toBe(1);
    expect(room?.presences.some((presence) => presence.userId === visitor.user.id)).toBe(true);
    expect(room?.updatedAt).toBeGreaterThan(0);
    expect(room?.totalBytes).toBeGreaterThan(0);
    expect(Array.isArray(room?.backups)).toBe(true);
    client.close();
  });

  it("lets owners rename and toggle visibility of their canvas", async () => {
    const renamed = await portalFetch(ctx.server.apiUrl, `/api/user/rooms/${roomId}`, owner.token, {
      method: "PATCH",
      body: JSON.stringify({ title: "Renamed Canvas", listed: false }),
    });
    expect(renamed.status).toBe(200);
    const body = (await renamed.json()) as { title: string; listed: boolean };
    expect(body.title).toBe("Renamed Canvas");
    expect(body.listed).toBe(false);

    const empty = await portalFetch(ctx.server.apiUrl, `/api/user/rooms/${roomId}`, owner.token, {
      method: "PATCH",
      body: JSON.stringify({}),
    });
    expect(empty.status).toBe(400);
  });

  it("creates, lists, downloads and deletes server backups only for the owner", async () => {
    const created = await portalFetch(ctx.server.apiUrl, `/api/user/rooms/${roomId}/backups`, owner.token, {
      method: "POST",
    });
    expect(created.status).toBe(200);
    const createdBody = (await created.json()) as {
      backup: { backupId: string; version: number; size: number; title: string };
    };
    expect(createdBody.backup.backupId).toBeTruthy();
    expect(createdBody.backup.title).toBe("Renamed Canvas");
    expect(createdBody.backup.size).toBeGreaterThan(0);

    const listed = await portalFetch(ctx.server.apiUrl, `/api/user/rooms/${roomId}/backups`, owner.token);
    const listedBody = (await listed.json()) as { backups: { backupId: string }[] };
    expect(listedBody.backups).toHaveLength(1);
    expect(listedBody.backups[0].backupId).toBe(createdBody.backup.backupId);

    const download = await portalFetch(
      ctx.server.apiUrl,
      `/api/user/rooms/${roomId}/backups/${createdBody.backup.backupId}`,
      owner.token,
    );
    expect(download.status).toBe(200);
    expect(download.headers.get("content-disposition")).toContain("attachment");
    const backupText = await download.text();
    const backup = JSON.parse(backupText) as {
      roomId: string;
      version: number;
      stage: { objects: Record<string, unknown>; order: string[] };
      passwordHash?: unknown;
    };
    expect(backup.roomId).toBe(roomId);
    expect(backup.stage.order).toEqual([]);
    expect(backup.passwordHash).toBeUndefined();

    const invalidId = await portalFetch(
      ctx.server.apiUrl,
      `/api/user/rooms/${roomId}/backups/does-not-exist`,
      owner.token,
    );
    expect(invalidId.status).toBe(404);

    const removed = await portalFetch(
      ctx.server.apiUrl,
      `/api/user/rooms/${roomId}/backups/${createdBody.backup.backupId}`,
      owner.token,
      { method: "DELETE" },
    );
    expect(removed.status).toBe(200);
    const missing = await portalFetch(
      ctx.server.apiUrl,
      `/api/user/rooms/${roomId}/backups/${createdBody.backup.backupId}`,
      owner.token,
    );
    expect(missing.status).toBe(404);
  });

  it("lets owners delete their own canvas and clears its backups", async () => {
    await portalFetch(ctx.server.apiUrl, `/api/user/rooms/${roomId}/backups`, owner.token, { method: "POST" });
    const removed = await portalFetch(ctx.server.apiUrl, `/api/user/rooms/${roomId}`, owner.token, {
      method: "DELETE",
    });
    expect(removed.status).toBe(200);

    const gone = await portalFetch(ctx.server.apiUrl, `/api/user/rooms/${roomId}/backups`, owner.token);
    expect(gone.status).toBe(404);

    const list = await portalFetch(ctx.server.apiUrl, "/api/user/rooms", owner.token);
    const listBody = (await list.json()) as { rooms: { roomId: string }[] };
    expect(listBody.rooms.some((item) => item.roomId === roomId)).toBe(false);
  });
});
