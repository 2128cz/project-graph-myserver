import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startServer, type RunningServer } from "../src/app";
import { loadConfig } from "../src/config";
import { diffStageMap, type StageMapDoc } from "../src/rooms/stageMap";
import {
  collabFetch,
  createRoom,
  createTestConfig,
  joinRoom,
  joinWs,
  registerAndSignIn,
  startTestServer,
  TestWsClient,
  type TestServerContext,
} from "./helpers";

const NODE_A = "11111111-1111-4111-8111-111111111111";
const emptyStage: StageMapDoc = { objects: {}, order: [] };
const stageWithA: StageMapDoc = {
  objects: { [NODE_A]: { _: "TextNode", uuid: NODE_A, text: "A" } },
  order: [NODE_A],
};

async function delay(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

describe("websocket lifecycle", () => {
  it("closes idle connections after heartbeat timeout and broadcasts leave", async () => {
    const ctx = await startTestServer({ heartbeatTimeoutMs: 300 });
    try {
      const alice = await registerAndSignIn(ctx.server.apiUrl, "alice@example.com", "Alice");
      const bob = await registerAndSignIn(ctx.server.apiUrl, "bob@example.com", "Bob");
      const room = await createRoom(ctx.server.collabUrl, alice.token);
      await joinRoom(ctx.server.collabUrl, bob.token, room.inviteCode);

      const aliceWs = await joinWs(ctx.server.collabUrl, alice.token, room.roomId);
      const bobWs = await joinWs(ctx.server.collabUrl, bob.token, room.roomId);

      const keepAlive = setInterval(() => bobWs.client.send({ type: "ping" }), 100);
      try {
        const code = await aliceWs.client.waitClosed(3000);
        expect(code).toBe(4000);
        const leave = await bobWs.client.next(
          (message) => message.type === "presence" && message.event === "leave",
          3000,
        );
        if (leave.type !== "presence") throw new Error("unexpected message");
        expect(leave.presence.sessionId).toBe(aliceWs.joined.you.sessionId);
        expect(ctx.server.registry.list(room.roomId)).toHaveLength(1);
      } finally {
        clearInterval(keepAlive);
        aliceWs.client.close();
        bobWs.client.close();
      }
    } finally {
      await ctx.cleanup();
    }
  });

  it("rejects malformed frames and ops before auth", async () => {
    const ctx = await startTestServer();
    try {
      const alice = await registerAndSignIn(ctx.server.apiUrl, "alice@example.com", "Alice");
      const room = await createRoom(ctx.server.collabUrl, alice.token);
      const client = await TestWsClient.connect(ctx.server.collabUrl, alice.token);

      client.sendRaw("{not-json");
      const badJson = await client.next((message) => message.type === "error");
      expect(badJson.type === "error" && badJson.message).toContain("无效的消息格式");

      client.send({ type: "op", baseVersion: 0, delta: { objects: {}, order: { _t: "a" } }, opId: "x" });
      const notAuthed = await client.next((message) => message.type === "error");
      expect(notAuthed.type === "error" && notAuthed.message).toContain("尚未加入房间");

      client.send({ type: "auth", token: alice.token });
      await client.next((message) => message.type === "auth_ok");
      client.send({ type: "join", roomId: room.roomId });
      await client.next((message) => message.type === "joined");
      client.sendRaw("[]");
      const badShape = await client.next(
        (message) => message.type === "error" && message.message.includes("无效的消息格式"),
      );
      expect(badShape.type).toBe("error");

      client.close();
      await delay(50);
    } finally {
      await ctx.cleanup();
    }
  });

  it("rejects websocket join for unknown room and closes", async () => {
    const ctx = await startTestServer();
    try {
      const alice = await registerAndSignIn(ctx.server.apiUrl, "alice@example.com", "Alice");
      const client = await TestWsClient.connect(ctx.server.collabUrl, alice.token);
      client.send({ type: "auth", token: alice.token });
      await client.next((message) => message.type === "auth_ok");
      client.send({ type: "join", roomId: "00000000-0000-4000-8000-000000000000" });
      const error = await client.next((message) => message.type === "error");
      expect(error.type === "error" && error.message).toContain("房间不存在");
      expect(await client.waitClosed()).toBe(4003);
    } finally {
      await ctx.cleanup();
    }
  });
});

describe("persistence and config", () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const cleanup = cleanups.pop()!;
      await cleanup();
    }
  });

  async function launch(dataDir: string, overrides = {}): Promise<RunningServer> {
    const server = await startServer(createTestConfig(dataDir, overrides));
    cleanups.push(() => server.close());
    return server;
  }

  function tempDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pg-server-persist-"));
    cleanups.push(async () => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
  }

  it("reloads rooms, versions and auth sessions from dataDir after restart", async () => {
    const dataDir = tempDir();
    const first = await launch(dataDir);
    const alice = await registerAndSignIn(first.apiUrl, "alice@example.com", "Alice");
    const bob = await registerAndSignIn(first.apiUrl, "bob@example.com", "Bob");
    const room = await createRoom(first.collabUrl, alice.token, emptyStage);
    await joinRoom(first.collabUrl, bob.token, room.inviteCode);

    const aliceWs = await joinWs(first.collabUrl, alice.token, room.roomId);
    aliceWs.client.send({
      type: "op",
      baseVersion: 0,
      delta: diffStageMap(emptyStage, stageWithA),
      opId: "persist-op",
    });
    await aliceWs.client.next((message) => message.type === "op");
    aliceWs.client.close();
    await delay(50);

    await first.close();

    const second = await launch(dataDir);
    const reloaded = second.roomManager.getRoom(room.roomId);
    expect(reloaded?.version).toBe(1);
    expect(reloaded?.data.stage).toEqual(stageWithA);
    expect(reloaded?.data.members.map((member) => member.userId).sort()).toEqual(
      [alice.user.id, bob.user.id].sort(),
    );

    const joinedAgain = await joinRoom(second.collabUrl, bob.token, room.inviteCode);
    expect(joinedAgain.stage).toEqual(stageWithA);
    expect(joinedAgain.you.role).toBe("editor");
    expect(await second.verifier.verify(alice.token)).toMatchObject({ email: "alice@example.com" });

    const secondBobWs = await joinWs(second.collabUrl, bob.token, room.roomId);
    expect(secondBobWs.joined.version).toBe(1);
    secondBobWs.client.close();

    const stale = await collabFetch(second.collabUrl, "/api/collab/rooms/join", "bad-token", {
      method: "POST",
      body: JSON.stringify({ inviteCode: room.inviteCode }),
    });
    expect(stale.status).toBe(401);
  });

  it("loads config defaults and env overrides", () => {
    const defaults = loadConfig({});
    expect(defaults).toMatchObject({
      host: "127.0.0.1",
      apiPort: 3000,
      collabPort: 3100,
      authMode: "local",
      authVerifyUrl: null,
      maxAttachmentBytes: 50 * 1024 * 1024,
      heartbeatTimeoutMs: 60_000,
    });
    expect(defaults.authBaseUrl).toBe("http://localhost:3000");

    const custom = loadConfig({
      HOST: "0.0.0.0",
      API_PORT: "4000",
      COLLAB_PORT: "4100",
      DATA_DIR: "custom-data",
      MAX_ATTACHMENT_BYTES: "2048",
      HEARTBEAT_TIMEOUT_MS: "5000",
      AUTH_MODE: "remote",
      AUTH_VERIFY_URL: "https://hub.graphif.dev/",
      AUTH_SECRET: "secret",
      AUTH_BASE_URL: "https://api.example.com/",
      AUTH_TRUSTED_ORIGINS: "https://client.example.com/, http://localhost:9999",
    });
    expect(custom).toMatchObject({
      host: "0.0.0.0",
      apiPort: 4000,
      collabPort: 4100,
      maxAttachmentBytes: 2048,
      heartbeatTimeoutMs: 5000,
      authMode: "remote",
      authVerifyUrl: "https://hub.graphif.dev",
      authSecret: "secret",
      authBaseUrl: "https://api.example.com",
    });
    expect(custom.trustedOrigins).toEqual(
      expect.arrayContaining([
        "https://api.example.com",
        "http://localhost:1420",
        "tauri://localhost",
        "https://client.example.com",
        "http://localhost:9999",
      ]),
    );
    expect(path.isAbsolute(custom.dataDir)).toBe(true);
  });

  it("remote auth mode verifies tokens via AUTH_VERIFY_URL without local better-auth", async () => {
    const remote = await startTestServer();
    try {
      const alice = await registerAndSignIn(remote.server.apiUrl, "alice@example.com", "Alice");
      const dataDir = tempDir();
      const proxy = await launch(dataDir, {
        authMode: "remote",
        authVerifyUrl: remote.server.apiUrl,
      });
      const user = await proxy.verifier.verify(alice.token);
      expect(user).toMatchObject({ id: alice.user.id, email: "alice@example.com", name: "Alice" });
      expect(await proxy.verifier.verify("bad-token")).toBeNull();

      const created = await createRoom(proxy.collabUrl, alice.token, emptyStage);
      expect(created.roomId).toBeTruthy();
    } finally {
      await remote.cleanup();
    }
  });
});
