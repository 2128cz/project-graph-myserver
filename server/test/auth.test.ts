import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

function postWithOrigin(url: string, origin: string, body: string): Promise<{ status: number; body: string }> {
  const target = new URL(url);
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: target.pathname,
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
          origin,
        },
      },
      (response) => {
        let text = "";
        response.on("data", (chunk) => {
          text += chunk;
        });
        response.on("end", () => resolve({ status: response.statusCode ?? 0, body: text }));
      },
    );
    request.on("error", reject);
    request.end(body);
  });
}
import { collabFetch, registerAndSignIn, startTestServer, TestWsClient, type TestServerContext } from "./helpers";

describe("account & cloud endpoints", () => {
  let ctx: TestServerContext;

  beforeAll(async () => {
    ctx = await startTestServer();
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it("registers, signs in and verifies bearer session", async () => {
    const api = ctx.server.apiUrl;
    const created = await registerAndSignIn(api, "alice@example.com", "Alice");
    expect(created.user.email).toBe("alice@example.com");
    expect(created.user.name).toBe("Alice");
    expect(created.token.length).toBeGreaterThan(10);

    const sessionResponse = await fetch(`${api}/api/auth/get-session`, {
      headers: { Authorization: `Bearer ${created.token}` },
    });
    expect(sessionResponse.status).toBe(200);
    const session = (await sessionResponse.json()) as { user?: { email?: string } };
    expect(session.user?.email).toBe("alice@example.com");

    const verify = await ctx.server.verifier.verify(created.token);
    expect(verify).toEqual({ id: created.user.id, email: "alice@example.com", name: "Alice" });
    expect(await ctx.server.verifier.verify("bogus-token")).toBeNull();
  });

  it("allows sign-in from desktop client origins", async () => {
    const api = ctx.server.apiUrl;
    await registerAndSignIn(api, "origin@example.com", "Origin");
    const body = JSON.stringify({ email: "origin@example.com", password: "password12345" });

    expect(ctx.server.config.trustedOrigins).toEqual(
      expect.arrayContaining([
        "http://localhost:1420",
        "http://127.0.0.1:1420",
        "tauri://localhost",
        "http://tauri.localhost",
        "https://tauri.localhost",
      ]),
    );

    const signInUrl = `${api}/api/auth/sign-in/email`;
    const allowed = await postWithOrigin(signInUrl, "http://localhost:1420", body);
    expect(allowed.status).toBe(200);
    expect((JSON.parse(allowed.body) as { token?: string }).token).toBeTruthy();

    const tauri = await postWithOrigin(signInUrl, "tauri://localhost", body);
    expect(tauri.status).toBe(200);
  });

  it("rejects collab requests without a valid token", async () => {
    const response = await collabFetch(ctx.server.collabUrl, "/api/collab/rooms", "", {
      method: "POST",
      body: JSON.stringify({ stage: { objects: {}, order: [] }, tags: [], references: { sections: {}, files: [] } }),
    });
    expect(response.status).toBe(401);
    expect(((await response.json()) as { error: string }).error).toBeTruthy();

    const bad = await collabFetch(ctx.server.collabUrl, "/api/collab/rooms", "invalid-token", {
      method: "POST",
      body: JSON.stringify({ stage: { objects: {}, order: [] }, tags: [], references: { sections: {}, files: [] } }),
    });
    expect(bad.status).toBe(401);
  });

  it("limits sign-in by client identity instead of one shared global bucket", async () => {
    const limited = await startTestServer({ authRateLimitEnabled: true });
    try {
      const api = limited.server.apiUrl;
      const email = "rate-client@example.com";
      const password = "password12345";
      const signIn = (deviceId: string, extraHeaders: Record<string, string> = {}) =>
        fetch(`${api}/api/auth/sign-in/email`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-device-id": deviceId, ...extraHeaders },
          body: JSON.stringify({ email, password }),
        });

      const signUp = await fetch(`${api}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-device-id": "rate-device-one" },
        body: JSON.stringify({ email, password, name: "Rate Client" }),
      });
      expect(signUp.ok).toBe(true);

      for (let index = 0; index < 3; index++) {
        const response = await signIn("rate-device-one", { "x-client-ip": `10.0.0.${index + 1}` });
        expect(response.status).toBe(200);
      }
      const blocked = await signIn("rate-device-one", { "x-client-ip": "10.0.0.99" });
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get("x-retry-after")).toBeTruthy();

      const otherDevice = await signIn("rate-device-two", { "x-client-ip": "10.0.0.99" });
      expect(otherDevice.status).toBe(200);
    } finally {
      await limited.cleanup();
    }
  });

  it("rejects invalid websocket auth and closes", async () => {
    const client = await TestWsClient.connect(ctx.server.collabUrl, "invalid-token");
    client.send({ type: "auth", token: "invalid-token" });
    const error = await client.next((message) => message.type === "error");
    expect(error.type).toBe("error");
    const code = await client.waitClosed();
    expect(code).toBe(4001);
  });

  it("serves cloud placeholder endpoints and pages", async () => {
    const api = ctx.server.apiUrl;
    const announcements = await fetch(`${api}/api/announcements`);
    expect(announcements.status).toBe(200);
    expect(await announcements.json()).toEqual([]);

    const donations = await fetch(`${api}/api/donations`);
    expect(donations.status).toBe(200);
    expect(await donations.json()).toEqual([]);

    const telemetry = await fetch(`${api}/api/telemetry`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ event: "启动应用", user: "device-1", data: {} }),
    });
    expect(telemetry.status).toBe(200);

    const register = await fetch(`${api}/register`);
    expect(register.status).toBe(200);
    expect(register.headers.get("content-type")).toContain("text/html");
    expect(await register.text()).toContain("Project Graph");

    const marketplace = await fetch(`${api}/ext/marketplace`);
    expect(marketplace.status).toBe(200);
    expect(await marketplace.text()).toContain("扩展市场");
  });
});
