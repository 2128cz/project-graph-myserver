import os from "node:os";
import type { ServerConfig } from "../config";

export interface PublicRequestLike {
  protocol?: string;
  headers?: Record<string, string | string[] | undefined>;
}

export interface PublicUrls {
  apiBaseUrl: string;
  collabBaseUrl: string;
}

function firstHeader(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0]?.split(",")[0]?.trim();
  if (typeof value !== "string") return undefined;
  return value.split(",")[0]?.trim();
}

function isLocalHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return normalized === "localhost" || normalized === "127.0.0.1" || normalized === "::1" || normalized === "0.0.0.0";
}

function parseHttpUrl(value: string | null | undefined): URL | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url;
  } catch {
    return null;
  }
}

function originFromHost(protocol: string, host: string | undefined): string | null {
  const cleanHost = (host ?? "").trim();
  if (!cleanHost || !/^[A-Za-z0-9.\-:\[\]]+$/.test(cleanHost)) return null;
  const url = parseHttpUrl(`${protocol === "https" ? "https" : "http"}://${cleanHost}`);
  return url ? url.origin : null;
}

function preferredLanIPv4(): string | null {
  const candidates: string[] = [];
  for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
    if (/docker|veth|br-|vmware|virtualbox|vethernet|wsl|tailscale|loopback/i.test(name)) continue;
    for (const address of addresses ?? []) {
      if (address.family !== "IPv4" || address.internal) continue;
      candidates.push(address.address);
    }
  }
  const privateIpv4 = candidates.find((ip) => /^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip));
  return privateIpv4 ?? candidates[0] ?? null;
}

function withPort(protocol: string, hostname: string, port: number): string {
  const url = parseHttpUrl(`${protocol}://${hostname}`);
  if (!url) return `${protocol}://${hostname}`;
  if (port > 0) url.port = String(port);
  return url.origin;
}

export function resolvePublicUrls(config: ServerConfig, request?: PublicRequestLike): PublicUrls {
  const explicitApi = parseHttpUrl(config.publicApiUrl);
  const authBase = parseHttpUrl(config.authBaseUrl);
  const headers = request?.headers ?? {};
  const forwardedHost = firstHeader(headers["x-forwarded-host"]);
  const requestHost = forwardedHost || firstHeader(headers["host"]);
  const forwardedProto = firstHeader(headers["x-forwarded-proto"]);
  const requestProtocol = (forwardedProto || request?.protocol || authBase?.protocol?.replace(":", "") || "http").toLowerCase();
  const requestOrigin = originFromHost(requestProtocol, requestHost);

  let apiUrl: URL | null = explicitApi;
  if (!apiUrl && requestOrigin) {
    const originUrl = parseHttpUrl(requestOrigin);
    if (originUrl && !isLocalHostname(originUrl.hostname)) apiUrl = originUrl;
  }
  if (!apiUrl && authBase && !isLocalHostname(authBase.hostname)) apiUrl = authBase;
  if (!apiUrl && requestOrigin) apiUrl = parseHttpUrl(requestOrigin);
  if (!apiUrl && authBase) apiUrl = authBase;
  if (!apiUrl) {
    const protocol = requestProtocol === "https" ? "https" : "http";
    const lanIp = preferredLanIPv4() || "127.0.0.1";
    apiUrl = parseHttpUrl(withPort(protocol, lanIp, config.publicApiPort)) ?? new URL(`http://127.0.0.1:${config.publicApiPort}`);
  }
  const apiBaseUrl = apiUrl.origin + (apiUrl.pathname === "/" ? "" : apiUrl.pathname.replace(/\/+$/, ""));

  let collabBaseUrl = config.publicCollabUrl;
  if (!collabBaseUrl) {
    const collab = new URL(apiUrl.origin);
    if (config.publicCollabPort > 0) collab.port = String(config.publicCollabPort);
    collabBaseUrl = collab.origin;
  }

  return { apiBaseUrl, collabBaseUrl };
}
