import fs from "node:fs";
import net from "node:net";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { startServer, type RunningServer } from "../src/app";
import type { ClientToServerMessage, ServerToClientMessage } from "../src/collab/protocol";
import type { ServerConfig } from "../src/config";

export interface TestServerContext {
  server: RunningServer;
  dataDir: string;
  cleanup(): Promise<void>;
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address() as AddressInfo;
      probe.close(() => resolve(address.port));
    });
  });
}

export function createTestConfig(dataDir: string, overrides: Partial<ServerConfig> = {}): ServerConfig {
  const authBaseUrl = overrides.authBaseUrl ?? "http://localhost:3000";
  return {
    host: "127.0.0.1",
    apiPort: 0,
    collabPort: 0,
    dataDir,
    dbPath: path.join(dataDir, "auth.sqlite"),
    metaDbPath: path.join(dataDir, "server.sqlite"),
    maxAttachmentBytes: 1024 * 1024,
    maxReleaseBytes: 4 * 1024 * 1024,
    heartbeatTimeoutMs: 60_000,
    authMode: "local",
    authVerifyUrl: null,
    authSecret: "test-secret-1234567890-abcdefghijklmnop",
    authBaseUrl,
    trustedOrigins: [
      authBaseUrl,
      "http://localhost:1420",
      "http://127.0.0.1:1420",
      "tauri://localhost",
      "http://tauri.localhost",
      "https://tauri.localhost",
    ],
    serverName: "Project Graph 协作服务器",
    publicApiUrl: null,
    publicCollabUrl: null,
    publicApiPort: 3000,
    publicCollabPort: 3100,
    ...overrides,
  };
}

export async function startTestServer(overrides: Partial<ServerConfig> = {}): Promise<TestServerContext> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pg-server-test-"));
  let configOverrides = overrides;
  if (!overrides.apiPort) {
    const apiPort = await getFreePort();
    const authBaseUrl = overrides.authBaseUrl ?? `http://localhost:${apiPort}`;
    configOverrides = {
      apiPort,
      authBaseUrl,
      trustedOrigins: [
        authBaseUrl,
        "http://localhost:1420",
        "http://127.0.0.1:1420",
        "tauri://localhost",
        "http://tauri.localhost",
        "https://tauri.localhost",
        ...(overrides.trustedOrigins ?? []),
      ],
      ...overrides,
    };
  }
  const config = createTestConfig(dataDir, configOverrides);
  const server = await startServer(config);
  return {
    server,
    dataDir,
    async cleanup() {
      await server.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

export interface TestUser {
  token: string;
  user: { id: string; email: string; name: string };
}

export async function registerAndSignIn(
  apiUrl: string,
  email: string,
  name: string,
  password = "password12345",
): Promise<TestUser> {
  const signUp = await fetch(`${apiUrl}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password, name }),
  });
  if (!signUp.ok) {
    throw new Error(`sign-up failed: ${signUp.status} ${await signUp.text()}`);
  }
  const signIn = await fetch(`${apiUrl}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const body = (await signIn.json()) as { token?: string; user?: { id: string; email: string; name: string } };
  if (!signIn.ok || !body.user) {
    throw new Error(`sign-in failed: ${signIn.status} ${JSON.stringify(body)}`);
  }
  const token = body.token || signIn.headers.get("set-auth-token") || "";
  if (!token) {
    throw new Error(`sign-in returned no token: ${JSON.stringify(body)} headers=${JSON.stringify([...signIn.headers])}`);
  }
  return { token, user: body.user };
}

export async function collabFetch(
  collabUrl: string,
  pathname: string,
  token: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body && typeof init.body === "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return fetch(`${collabUrl}${pathname}`, { ...init, headers });
}

export async function createRoom(collabUrl: string, token: string, stage = { objects: {}, order: [] as string[] }) {
  const response = await collabFetch(collabUrl, "/api/collab/rooms", token, {
    method: "POST",
    body: JSON.stringify({ stage, tags: ["tag1"], references: { sections: {}, files: [] } }),
  });
  if (!response.ok) throw new Error(`createRoom failed: ${response.status} ${await response.text()}`);
  return (await response.json()) as {
    roomId: string;
    inviteCode: string;
    version: number;
    stage: { objects: Record<string, unknown>; order: string[] };
    tags: string[];
    references: { sections: Record<string, string[]>; files: string[] };
    members: { userId: string; role: string; name: string; email: string }[];
  };
}

export async function joinRoom(collabUrl: string, token: string, inviteCode: string) {
  const response = await collabFetch(collabUrl, "/api/collab/rooms/join", token, {
    method: "POST",
    body: JSON.stringify({ inviteCode }),
  });
  if (!response.ok) throw new Error(`joinRoom failed: ${response.status} ${await response.text()}`);
  return (await response.json()) as Awaited<ReturnType<typeof createRoom>> & {
    you: { userId: string; role: string; name: string; email: string };
  };
}

interface Waiter {
  predicate: (message: ServerToClientMessage) => boolean;
  resolve: (message: ServerToClientMessage) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class TestWsClient {
  readonly messages: ServerToClientMessage[] = [];
  closed = false;
  closeCode: number | null = null;
  private readonly waiters: Waiter[] = [];
  private readonly consumed = new Set<ServerToClientMessage>();
  private readonly closeWaiters: ((code: number) => void)[] = [];

  private constructor(private readonly ws: WebSocket) {
    ws.on("message", (data) => {
      const message = JSON.parse(data.toString()) as ServerToClientMessage;
      this.messages.push(message);
      for (let i = 0; i < this.waiters.length; i++) {
        const waiter = this.waiters[i];
        if (waiter.predicate(message)) {
          this.consumed.add(message);
          clearTimeout(waiter.timer);
          this.waiters.splice(i, 1);
          waiter.resolve(message);
          break;
        }
      }
    });
    ws.on("close", (code) => {
      this.closed = true;
      this.closeCode = code;
      for (const resolve of this.closeWaiters.splice(0)) resolve(code);
      for (const waiter of this.waiters.splice(0)) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error("websocket closed"));
      }
    });
    ws.on("error", () => {
      /* close event handles cleanup */
    });
  }

  static async connect(collabUrl: string, token: string): Promise<TestWsClient> {
    const wsUrl = `${collabUrl.replace(/^http/, "ws")}/ws?token=${encodeURIComponent(token)}`;
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", (error) => reject(error));
      ws.once("unexpected-response", (_request, response) => reject(new Error(`unexpected response ${response.statusCode}`)));
    });
    return new TestWsClient(ws);
  }

  send(message: ClientToServerMessage): void {
    this.ws.send(JSON.stringify(message));
  }

  sendRaw(data: string): void {
    this.ws.send(data);
  }

  next<T extends ServerToClientMessage>(
    predicate: (message: ServerToClientMessage) => boolean,
    timeoutMs = 4000,
  ): Promise<T> {
    for (const message of this.messages) {
      if (!this.consumed.has(message) && predicate(message)) {
        this.consumed.add(message);
        return Promise.resolve(message as T);
      }
    }
    return new Promise<T>((resolve, reject) => {
      const waiter: Waiter = {
        predicate,
        resolve: (message) => resolve(message as T),
        reject,
        timer: setTimeout(() => {
          const index = this.waiters.indexOf(waiter);
          if (index >= 0) this.waiters.splice(index, 1);
          reject(
            new Error(
              `timed out waiting for message; received: ${JSON.stringify(this.messages.map((m) => m.type))}`,
            ),
          );
        }, timeoutMs),
      };
      this.waiters.push(waiter);
    });
  }

  waitClosed(timeoutMs = 4000): Promise<number> {
    if (this.closed) return Promise.resolve(this.closeCode ?? 1006);
    return new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timed out waiting for close")), timeoutMs);
      this.closeWaiters.push((code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });
  }

  close(): void {
    this.ws.close();
  }
}

export async function joinWs(
  collabUrl: string,
  token: string,
  roomId: string,
): Promise<{ client: TestWsClient; joined: Extract<ServerToClientMessage, { type: "joined" }> }> {
  const client = await TestWsClient.connect(collabUrl, token);
  client.send({ type: "auth", token });
  await client.next((message) => message.type === "auth_ok");
  client.send({ type: "join", roomId });
  const joined = await client.next<Extract<ServerToClientMessage, { type: "joined" }>>(
    (message) => message.type === "joined",
  );
  return { client, joined };
}
