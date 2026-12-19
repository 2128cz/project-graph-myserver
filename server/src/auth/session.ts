import type { ServerConfig } from "../config";
import type { UserStore } from "../users/UserStore";
import type { AuthInstance } from "./betterAuth";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

export interface AuthVerifier {
  verify(token: string): Promise<AuthUser | null>;
  clear?(): void;
}

function toAuthUser(value: { id?: unknown; email?: unknown; name?: unknown } | null | undefined): AuthUser | null {
  if (!value || typeof value.id !== "string" || typeof value.email !== "string") return null;
  return {
    id: value.id,
    email: value.email,
    name: typeof value.name === "string" ? value.name : "",
  };
}

export function createLocalVerifier(auth: AuthInstance): AuthVerifier {
  return {
    async verify(token: string): Promise<AuthUser | null> {
      if (!token) return null;
      try {
        const session = await auth.api.getSession({
          headers: new Headers({ authorization: "Bearer " + token }),
        });
        return toAuthUser(session?.user);
      } catch {
        return null;
      }
    },
  };
}

export function createRemoteVerifier(baseUrl: string): AuthVerifier {
  const verifyUrl = baseUrl.replace(/\/+$/, "") + "/api/auth/get-session";
  return {
    async verify(token: string): Promise<AuthUser | null> {
      if (!token) return null;
      try {
        const response = await fetch(verifyUrl, {
          headers: { Authorization: "Bearer " + token },
        });
        if (!response.ok) return null;
        const body = (await response.json()) as { user?: { id?: unknown; email?: unknown; name?: unknown } } | null;
        return toAuthUser(body?.user);
      } catch {
        return null;
      }
    },
  };
}

function createHybridVerifier(local: AuthVerifier, remote: AuthVerifier): AuthVerifier {
  return {
    async verify(token: string): Promise<AuthUser | null> {
      const localUser = await local.verify(token);
      if (localUser) return localUser;
      return remote.verify(token);
    },
  };
}

export function createAuthVerifier(config: ServerConfig, auth?: AuthInstance): AuthVerifier {
  if (config.authMode === "remote") {
    if (!config.authVerifyUrl) throw new Error("AUTH_MODE=remote 需要配置 AUTH_VERIFY_URL");
    return createRemoteVerifier(config.authVerifyUrl);
  }
  if (!auth) throw new Error("本地认证模式缺少 better-auth 实例");
  const local = createLocalVerifier(auth);
  if (config.authMode === "hybrid") {
    if (!config.authVerifyUrl) {
      return local;
    }
    return createHybridVerifier(local, createRemoteVerifier(config.authVerifyUrl));
  }
  return local;
}

export function withUserStore(verifier: AuthVerifier, userStore: UserStore): AuthVerifier {
  return {
    async verify(token: string): Promise<AuthUser | null> {
      const user = await verifier.verify(token);
      if (!user) return null;
      const meta = userStore.ensureUser(user);
      if (meta.disabled) return null;
      return user;
    },
    clear() {
      verifier.clear?.();
    },
  };
}

const CACHE_TTL_MS = 30_000;

export function withVerifierCache(verifier: AuthVerifier): AuthVerifier {
  const cache = new Map<string, { user: AuthUser; expiresAt: number }>();
  return {
    async verify(token: string): Promise<AuthUser | null> {
      if (!token) return null;
      const now = Date.now();
      const cached = cache.get(token);
      if (cached && cached.expiresAt > now) return cached.user;
      const user = await verifier.verify(token);
      if (user) {
        cache.set(token, { user, expiresAt: now + CACHE_TTL_MS });
      } else {
        cache.delete(token);
      }
      return user;
    },
    clear() {
      cache.clear();
    },
  };
}
