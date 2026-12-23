import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  collabFetch,
  createRoom,
  joinRoom,
  registerAndSignIn,
  startTestServer,
  TestWsClient,
  type TestServerContext,
  type TestUser,
} from "./helpers";

async function adminFetch(apiUrl: string, pathname: string, token: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body && typeof init.body === "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return fetch(`${apiUrl}${pathname}`, { ...init, headers });
}

describe("public pages, admin backend and account management", () => {
  let ctx: TestServerContext;
  let admin: TestUser;
  let member: TestUser;

  beforeAll(async () => {
    ctx = await startTestServer();
    admin = await registerAndSignIn(ctx.server.apiUrl, "admin@example.com", "Admin");
    member = await registerAndSignIn(ctx.server.apiUrl, "member@example.com", "Member");
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it("makes the first registered local account a super admin and blocks normal users", async () => {
    const me = await adminFetch(ctx.server.apiUrl, "/api/admin/me", admin.token);
    expect(me.status).toBe(200);
    const meBody = (await me.json()) as { meta: { role: string } };
    expect(meBody.meta.role).toBe("superadmin");

    const stats = await adminFetch(ctx.server.apiUrl, "/api/admin/stats", member.token);
    expect(stats.status).toBe(403);

    const anonymous = await adminFetch(ctx.server.apiUrl, "/api/admin/stats", "");
    expect(anonymous.status).toBe(401);
  });

  it("enforces super admin hierarchy for role changes and account protection", async () => {
    const superadminTarget = await adminFetch(ctx.server.apiUrl, `/api/admin/users/${admin.user.id}`, admin.token, {
      method: "PATCH",
      body: JSON.stringify({ role: "user" }),
    });
    expect(superadminTarget.status).toBe(400);

    const superadminDisable = await adminFetch(ctx.server.apiUrl, `/api/admin/users/${admin.user.id}`, admin.token, {
      method: "PATCH",
      body: JSON.stringify({ disabled: true }),
    });
    expect(superadminDisable.status).toBe(403);

    const promote = await adminFetch(ctx.server.apiUrl, `/api/admin/users/${member.user.id}`, admin.token, {
      method: "PATCH",
      body: JSON.stringify({ role: "admin" }),
    });
    expect(promote.status).toBe(200);
    expect(((await promote.json()) as { user: { role: string } }).user.role).toBe("admin");

    const adminDemoteSuper = await adminFetch(ctx.server.apiUrl, `/api/admin/users/${admin.user.id}`, member.token, {
      method: "PATCH",
      body: JSON.stringify({ role: "user" }),
    });
    expect(adminDemoteSuper.status).toBe(403);

    const adminDemoteSelf = await adminFetch(ctx.server.apiUrl, `/api/admin/users/${member.user.id}`, member.token, {
      method: "PATCH",
      body: JSON.stringify({ role: "user" }),
    });
    expect(adminDemoteSelf.status).toBe(403);

    const adminDisableSuper = await adminFetch(ctx.server.apiUrl, `/api/admin/users/${admin.user.id}`, member.token, {
      method: "PATCH",
      body: JSON.stringify({ disabled: true }),
    });
    expect(adminDisableSuper.status).toBe(403);

    const normalUser = await registerAndSignIn(ctx.server.apiUrl, "role-target@example.com", "Role Target");
    const adminPromote = await adminFetch(ctx.server.apiUrl, `/api/admin/users/${normalUser.user.id}`, member.token, {
      method: "PATCH",
      body: JSON.stringify({ role: "admin" }),
    });
    expect(adminPromote.status).toBe(403);

    const demote = await adminFetch(ctx.server.apiUrl, `/api/admin/users/${member.user.id}`, admin.token, {
      method: "PATCH",
      body: JSON.stringify({ role: "user" }),
    });
    expect(demote.status).toBe(200);
    expect(((await demote.json()) as { user: { role: string } }).user.role).toBe("user");

    const deniedAfterDemote = await adminFetch(ctx.server.apiUrl, "/api/admin/stats", member.token);
    expect(deniedAfterDemote.status).toBe(403);
  });

  it("serves unified login portal for landing, register and admin pages plus public info", async () => {
    const landing = await fetch(`${ctx.server.apiUrl}/`);
    expect(landing.status).toBe(200);
    const landingHtml = await landing.text();
    expect(landingHtml).toContain("Project Graph");
    expect(landingHtml).toContain('id="loginForm"');
    expect(landingHtml).toContain('id="registerForm"');

    const register = await fetch(`${ctx.server.apiUrl}/register`);
    expect(register.status).toBe(200);
    expect(await register.text()).toContain("sign-up/email");

    const adminPage = await fetch(`${ctx.server.apiUrl}/admin`);
    expect(adminPage.status).toBe(200);
    const adminHtml = await adminPage.text();
    expect(adminHtml).toContain("/api/admin/stats");
    expect(adminHtml).toContain('id="loginForm"');
    expect(adminHtml).not.toContain("管理后台登录");

    const info = await fetch(`${ctx.server.apiUrl}/api/public/info`);
    const infoBody = (await info.json()) as { name: string; authMode: string; downloads: unknown[]; hasUsers: boolean };
    expect(infoBody.name).toBe("Project Graph 协作服务器");
    expect(infoBody.authMode).toBe("local");
    expect(infoBody.hasUsers).toBe(true);
    expect(Array.isArray(infoBody.downloads)).toBe(true);
  });

  it("reports rooms, users and traffic in admin stats", async () => {
    const room = await createRoom(ctx.server.collabUrl, admin.token);
    await joinRoom(ctx.server.collabUrl, member.token, room.inviteCode);
    const memberWs = await joinWsWithToken(ctx.server.collabUrl, member.token, room.roomId);
    memberWs.send({ type: "chat", text: "hello" });
    await memberWs.next((message) => message.type === "chat");

    const statsResponse = await adminFetch(ctx.server.apiUrl, "/api/admin/stats", admin.token);
    expect(statsResponse.status).toBe(200);
    const stats = (await statsResponse.json()) as {
      server: {
        connections: number;
        roomCount: number;
        userCount: number;
        onlineRooms: number;
        totalRoomBytes: number;
        bytesInTotal: number;
        bytesOutTotal: number;
      };
      rooms: { roomId: string; onlineCount: number; members: unknown[]; totalBytes: number; stageBytes: number }[];
    };
    expect(stats.server.connections).toBeGreaterThanOrEqual(1);
    expect(stats.server.roomCount).toBeGreaterThanOrEqual(1);
    expect(stats.server.userCount).toBeGreaterThanOrEqual(2);
    expect(stats.server.onlineRooms).toBeGreaterThanOrEqual(1);
    expect(stats.server.totalRoomBytes).toBeGreaterThan(0);
    expect(stats.server.bytesInTotal).toBeGreaterThan(0);
    expect(stats.server.bytesOutTotal).toBeGreaterThan(0);
    const roomInfo = stats.rooms.find((item) => item.roomId === room.roomId);
    expect(roomInfo?.onlineCount).toBe(1);
    expect(roomInfo?.members.length).toBe(2);
    expect(roomInfo?.stageBytes).toBeGreaterThan(0);

    memberWs.close();
  });

  it("lets admin reset passwords and deletes old sessions", async () => {
    const resetResponse = await adminFetch(
      ctx.server.apiUrl,
      `/api/admin/users/${member.user.id}/reset-password`,
      admin.token,
      { method: "POST", body: JSON.stringify({}) },
    );
    expect(resetResponse.status).toBe(200);
    const resetBody = (await resetResponse.json()) as { generated: boolean; temporaryPassword?: string };
    expect(resetBody.generated).toBe(true);
    expect(resetBody.temporaryPassword).toBeTruthy();

    const oldSession = await collabFetch(ctx.server.collabUrl, "/api/collab/rooms", member.token);
    expect(oldSession.status).toBe(401);

    const oldPasswordLogin = await fetch(`${ctx.server.apiUrl}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "member@example.com", password: "password12345" }),
    });
    expect(oldPasswordLogin.ok).toBe(false);

    const newLogin = await fetch(`${ctx.server.apiUrl}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "member@example.com", password: resetBody.temporaryPassword }),
    });
    expect(newLogin.ok).toBe(true);
    const loginBody = (await newLogin.json()) as { token?: string };
    expect(loginBody.token).toBeTruthy();
    member = { ...member, token: loginBody.token! };

    const extraLogin = await registerAndSignIn(ctx.server.apiUrl, "third@example.com", "Third");
    member = extraLogin;
  });

  it("blocks disabled accounts on HTTP and WebSocket", async () => {
    const response = await adminFetch(ctx.server.apiUrl, `/api/admin/users/${member.user.id}`, admin.token, {
      method: "PATCH",
      body: JSON.stringify({ disabled: true }),
    });
    expect(response.status).toBe(200);

    const collabResponse = await collabFetch(ctx.server.collabUrl, "/api/collab/rooms", member.token);
    expect(collabResponse.status).toBe(401);

    const ws = await TestWsClient.connect(ctx.server.collabUrl, member.token);
    ws.send({ type: "auth", token: member.token });
    const error = await ws.next((message) => message.type === "error");
    expect(error.type).toBe("error");
    const closeCode = await ws.waitClosed();
    expect(closeCode).toBe(4001);

    const enableResponse = await adminFetch(ctx.server.apiUrl, `/api/admin/users/${member.user.id}`, admin.token, {
      method: "PATCH",
      body: JSON.stringify({ disabled: false }),
    });
    expect(enableResponse.status).toBe(200);
  });

  it("lists users with owned rooms and storage sizes", async () => {
    const response = await adminFetch(ctx.server.apiUrl, "/api/admin/users", admin.token);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      users: {
        userId: string;
        role: string;
        localAccount: boolean;
        roomCount: number;
        totalBytes: number;
        rooms: { roomId: string; roomCode: string; totalBytes: number }[];
      }[];
    };
    const adminEntry = body.users.find((user) => user.userId === admin.user.id);
    expect(adminEntry?.role).toBe("superadmin");
    expect(adminEntry?.localAccount).toBe(true);
    expect(adminEntry?.roomCount).toBeGreaterThanOrEqual(1);
    expect(adminEntry?.totalBytes).toBeGreaterThan(0);
    expect(adminEntry?.rooms[0].roomCode).toBeTruthy();
  });

  it("uploads, serves, keeps history and deletes release downloads", async () => {
    const normalUser = await registerAndSignIn(ctx.server.apiUrl, "normal@example.com", "Normal");
    const content = Buffer.from("fake-installer-binary");
    const upload = await fetch(
      `${ctx.server.apiUrl}/api/admin/releases/ProjectGraph_1.0.0_setup.exe?notes=${encodeURIComponent("修复打开工程失败的问题\n优化协作体验")}`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${admin.token}`,
          "content-type": "application/octet-stream",
        },
        body: content,
      },
    );
    expect(upload.status).toBe(200);

    const secondUpload = await fetch(`${ctx.server.apiUrl}/api/admin/releases/ProjectGraph_1.0.1_setup.exe`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${admin.token}`,
        "content-type": "application/octet-stream",
      },
      body: Buffer.from("fake-installer-binary-2"),
    });
    expect(secondUpload.status).toBe(200);

    const info = (await (await fetch(`${ctx.server.apiUrl}/api/public/info`)).json()) as {
      downloads: { name: string; size: number; notes: string; available: boolean }[];
    };
    expect(info.downloads).toHaveLength(2);
    expect(
      info.downloads.find((file) => file.name === "ProjectGraph_1.0.0_setup.exe"),
    ).toMatchObject({ size: content.length, notes: "修复打开工程失败的问题\n优化协作体验", available: true });

    const download = await fetch(`${ctx.server.apiUrl}/downloads/ProjectGraph_1.0.0_setup.exe`);
    expect(download.status).toBe(200);
    expect(Buffer.from(await download.arrayBuffer()).toString()).toBe("fake-installer-binary");

    const patchNotes = await fetch(`${ctx.server.apiUrl}/api/admin/releases/ProjectGraph_1.0.0_setup.exe`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${admin.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ notes: "给普通用户看的新说明" }),
    });
    expect(patchNotes.status).toBe(200);

    const forbidden = await fetch(`${ctx.server.apiUrl}/api/admin/releases/x.exe`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${normalUser.token}`, "content-type": "application/octet-stream" },
      body: content,
    });
    expect(forbidden.status).toBe(403);

    const remove = await fetch(`${ctx.server.apiUrl}/api/admin/releases/ProjectGraph_1.0.0_setup.exe`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${admin.token}` },
    });
    expect(remove.status).toBe(200);
    const gone = await fetch(`${ctx.server.apiUrl}/downloads/ProjectGraph_1.0.0_setup.exe`);
    expect(gone.status).toBe(404);

    const history = (await (await fetch(`${ctx.server.apiUrl}/api/public/info`)).json()) as {
      downloads: { name: string; notes: string; available: boolean; removedAt?: number }[];
    };
    expect(history.downloads.map((file) => file.name)).toEqual(
      expect.arrayContaining(["ProjectGraph_1.0.0_setup.exe", "ProjectGraph_1.0.1_setup.exe"]),
    );
    const removedEntry = history.downloads.find((file) => file.name === "ProjectGraph_1.0.0_setup.exe");
    expect(removedEntry).toMatchObject({ available: false, notes: "给普通用户看的新说明" });
    expect(removedEntry?.removedAt).toBeTypeOf("number");

    const forbiddenRecordDelete = await fetch(
      `${ctx.server.apiUrl}/api/admin/releases/ProjectGraph_1.0.0_setup.exe/record`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${normalUser.token}` },
      },
    );
    expect(forbiddenRecordDelete.status).toBe(403);

    const deleteRecord = await fetch(`${ctx.server.apiUrl}/api/admin/releases/ProjectGraph_1.0.0_setup.exe/record`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${admin.token}` },
    });
    expect(deleteRecord.status).toBe(200);
    const afterDeleteRecord = (await (await fetch(`${ctx.server.apiUrl}/api/public/info`)).json()) as {
      downloads: { name: string }[];
    };
    expect(afterDeleteRecord.downloads.some((file) => file.name === "ProjectGraph_1.0.0_setup.exe")).toBe(false);
    expect(afterDeleteRecord.downloads.some((file) => file.name === "ProjectGraph_1.0.1_setup.exe")).toBe(true);
  });

  it("stores, updates and clears release version metadata", async () => {
    const upload = await fetch(
      `${ctx.server.apiUrl}/api/admin/releases/ProjectGraph_4.3.9-rem9_x64-setup.exe?notes=${encodeURIComponent("版本说明")}&version=${encodeURIComponent("v4.3.9-rem9")}`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${admin.token}`,
          "content-type": "application/octet-stream",
        },
        body: Buffer.from("versioned-installer"),
      },
    );
    expect(upload.status).toBe(200);
    const uploaded = (await upload.json()) as { release: { version?: string } };
    expect(uploaded.release.version).toBe("4.3.9-rem9");

    const fallbackUpload = await fetch(`${ctx.server.apiUrl}/api/admin/releases/ProjectGraph_1.2.3_x64-setup.exe`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${admin.token}`,
        "content-type": "application/octet-stream",
      },
      body: Buffer.from("fallback-installer"),
    });
    expect(fallbackUpload.status).toBe(200);

    const invalidUpload = await fetch(
      `${ctx.server.apiUrl}/api/admin/releases/ProjectGraph_9.9.9_x64-setup.exe?version=${encodeURIComponent("../bad")}`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${admin.token}`,
          "content-type": "application/octet-stream",
        },
        body: Buffer.from("invalid-version"),
      },
    );
    expect(invalidUpload.status).toBe(400);

    const info = (await (await fetch(`${ctx.server.apiUrl}/api/public/info`)).json()) as {
      downloads: { name: string; version?: string }[];
    };
    expect(info.downloads.find((file) => file.name === "ProjectGraph_4.3.9-rem9_x64-setup.exe")?.version).toBe(
      "4.3.9-rem9",
    );
    expect(info.downloads.find((file) => file.name === "ProjectGraph_1.2.3_x64-setup.exe")?.version).toBe("1.2.3");

    const patchNotes = await adminFetch(ctx.server.apiUrl, "/api/admin/releases/ProjectGraph_1.2.3_x64-setup.exe", admin.token, {
      method: "PATCH",
      body: JSON.stringify({ notes: "only notes" }),
    });
    expect(patchNotes.status).toBe(200);
    const metaAfterNotes = JSON.parse(fs.readFileSync(path.join(ctx.dataDir, "releases.json"), "utf8")) as {
      name: string;
      version?: string;
    }[];
    expect(metaAfterNotes.find((item) => item.name === "ProjectGraph_1.2.3_x64-setup.exe")).not.toHaveProperty(
      "version",
    );

    const patchVersion = await adminFetch(
      ctx.server.apiUrl,
      "/api/admin/releases/ProjectGraph_1.2.3_x64-setup.exe",
      admin.token,
      {
        method: "PATCH",
        body: JSON.stringify({ version: "2.0.0" }),
      },
    );
    expect(patchVersion.status).toBe(200);
    const patched = (await patchVersion.json()) as { release: { version?: string } };
    expect(patched.release.version).toBe("2.0.0");

    const clearVersion = await adminFetch(
      ctx.server.apiUrl,
      "/api/admin/releases/ProjectGraph_1.2.3_x64-setup.exe",
      admin.token,
      {
        method: "PATCH",
        body: JSON.stringify({ version: null }),
      },
    );
    expect(clearVersion.status).toBe(200);
    const cleared = (await clearVersion.json()) as { release: { version?: string } };
    expect(cleared.release.version).toBe("1.2.3");

    const invalidPatch = await adminFetch(
      ctx.server.apiUrl,
      "/api/admin/releases/ProjectGraph_1.2.3_x64-setup.exe",
      admin.token,
      {
        method: "PATCH",
        body: JSON.stringify({ version: "bad version" }),
      },
    );
    expect(invalidPatch.status).toBe(400);
    const emptyPatch = await adminFetch(
      ctx.server.apiUrl,
      "/api/admin/releases/ProjectGraph_1.2.3_x64-setup.exe",
      admin.token,
      {
        method: "PATCH",
        body: JSON.stringify({}),
      },
    );
    expect(emptyPatch.status).toBe(400);

    const removeVersioned = await adminFetch(
      ctx.server.apiUrl,
      "/api/admin/releases/ProjectGraph_4.3.9-rem9_x64-setup.exe",
      admin.token,
      { method: "DELETE" },
    );
    expect(removeVersioned.status).toBe(200);
    const infoAfterDelete = (await (await fetch(`${ctx.server.apiUrl}/api/public/info`)).json()) as {
      downloads: { name: string; available: boolean; version?: string }[];
    };
    expect(
      infoAfterDelete.downloads.find((file) => file.name === "ProjectGraph_4.3.9-rem9_x64-setup.exe"),
    ).toMatchObject({ available: false, version: "4.3.9-rem9" });
  });

  it("lets admin delete rooms and closes their websocket connections", async () => {
    const room = await createRoom(ctx.server.collabUrl, admin.token);
    const ws = await joinWsWithToken(ctx.server.collabUrl, admin.token, room.roomId);
    const remove = await fetch(`${ctx.server.apiUrl}/api/admin/rooms/${room.roomId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${admin.token}` },
    });
    expect(remove.status).toBe(200);
    await ws.waitClosed();
    const list = await adminFetch(ctx.server.apiUrl, "/api/admin/rooms", admin.token);
    const listBody = (await list.json()) as { rooms: { roomId: string }[] };
    expect(listBody.rooms.some((item) => item.roomId === room.roomId)).toBe(false);
  });
});

async function joinWsWithToken(collabUrl: string, token: string, roomId: string) {
  const client = await TestWsClient.connect(collabUrl, token);
  client.send({ type: "auth", token });
  await client.next((message) => message.type === "auth_ok");
  client.send({ type: "join", roomId });
  await client.next((message) => message.type === "joined");
  return client;
}
