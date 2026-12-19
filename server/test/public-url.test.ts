import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config";
import { PORTAL_PAGE_HTML } from "../src/web/portalPage";
import { resolvePublicUrls } from "../src/web/publicUrl";

describe("public server urls", () => {
  it("uses docker host-mapped ports and LAN request host", () => {
    const config = loadConfig({
      HOST: "0.0.0.0",
      API_PORT: "3000",
      COLLAB_PORT: "3100",
      PUBLIC_API_PORT: "3010",
      PUBLIC_COLLAB_PORT: "3100",
      AUTH_BASE_URL: "http://192.168.0.36:3010",
    });
    expect(resolvePublicUrls(config, { protocol: "http", headers: { host: "192.168.0.36:3010" } })).toEqual({
      apiBaseUrl: "http://192.168.0.36:3010",
      collabBaseUrl: "http://192.168.0.36:3100",
    });
  });

  it("prefers forwarded host and proto behind a reverse proxy", () => {
    const config = loadConfig({
      API_PORT: "3000",
      PUBLIC_API_PORT: "3000",
      PUBLIC_COLLAB_PORT: "3100",
      AUTH_BASE_URL: "http://localhost:3000",
    });
    expect(
      resolvePublicUrls(config, {
        protocol: "http",
        headers: { "x-forwarded-host": "pg.example.com", "x-forwarded-proto": "https" },
      }),
    ).toEqual({
      apiBaseUrl: "https://pg.example.com",
      collabBaseUrl: "https://pg.example.com:3100",
    });
  });

  it("falls back to explicit public urls", () => {
    const config = loadConfig({
      API_PORT: "3000",
      PUBLIC_API_URL: "https://api.example.com/pg/",
      PUBLIC_COLLAB_URL: "https://collab.example.com",
    });
    const resolved = resolvePublicUrls(config, { headers: { host: "192.168.0.36:3010" } });
    expect(resolved.apiBaseUrl).toBe("https://api.example.com/pg");
    expect(resolved.collabBaseUrl).toBe("https://collab.example.com");
  });

  it("does not expose internal port when portal is opened on localhost with a LAN auth base", () => {
    const config = loadConfig({
      API_PORT: "3000",
      PUBLIC_API_PORT: "3010",
      PUBLIC_COLLAB_PORT: "3100",
      AUTH_BASE_URL: "http://192.168.0.36:3010",
    });
    expect(resolvePublicUrls(config, { protocol: "http", headers: { host: "localhost:3010" } })).toEqual({
      apiBaseUrl: "http://192.168.0.36:3010",
      collabBaseUrl: "http://192.168.0.36:3100",
    });
  });

  it("renders the quick connect help box in the portal page", () => {
    expect(PORTAL_PAGE_HTML).toContain('id="quickConnect"');
    expect(PORTAL_PAGE_HTML).toContain("快速连接");
    expect(PORTAL_PAGE_HTML).toContain("设置 → 账户");
    expect(PORTAL_PAGE_HTML).toContain("quickConnectCopy");
  });
});
