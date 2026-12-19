import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
