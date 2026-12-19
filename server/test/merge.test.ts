import { describe, expect, it } from "vitest";
import { mergeStageMaps } from "../src/rooms/stageMerge";
import { ElementLockManager } from "../src/rooms/ElementLockManager";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";

const doc = (objects: Record<string, unknown>, order = Object.keys(objects)) => ({ objects, order });

describe("mergeStageMaps", () => {
  it("applies local-only and server-only changes to different fields", () => {
    const base = doc({ [A]: { _: "TextNode", uuid: A, text: "base", location: { x: 0, y: 0 } } });
    const local = doc({ [A]: { _: "TextNode", uuid: A, text: "local", location: { x: 0, y: 0 } } });
    const server = doc({ [A]: { _: "TextNode", uuid: A, text: "base", location: { x: 10, y: 0 } } });
    const result = mergeStageMaps(base, local, server);
    expect(result.conflicts).toEqual([]);
    expect(result.merged.objects[A]).toEqual({
      _: "TextNode",
      uuid: A,
      text: "local",
      location: { x: 10, y: 0 },
    });
  });

  it("reports field conflicts and keeps server value in merged result", () => {
    const base = doc({ [A]: { _: "TextNode", uuid: A, text: "base" } });
    const local = doc({ [A]: { _: "TextNode", uuid: A, text: "local" } });
    const server = doc({ [A]: { _: "TextNode", uuid: A, text: "server" } });
    const result = mergeStageMaps(base, local, server);
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0]).toMatchObject({
      key: `${A}/text`,
      entityId: A,
      kind: "modified",
      localValue: "local",
      serverValue: "server",
    });
    expect((result.merged.objects[A] as { text: string }).text).toBe("server");
  });

  it("merges additions from both sides without conflicts", () => {
    const base = doc({});
    const local = doc({ [A]: { _: "TextNode", uuid: A, text: "a" } });
    const server = doc({ [B]: { _: "TextNode", uuid: B, text: "b" } });
    const result = mergeStageMaps(base, local, server);
    expect(result.conflicts.filter((item) => item.kind !== "order")).toEqual([]);
    expect(Object.keys(result.merged.objects).sort()).toEqual([A, B].sort());
  });

  it("treats delete vs modify as conflict with entity-level key", () => {
    const base = doc({ [A]: { _: "TextNode", uuid: A, text: "base" } });
    const local = doc({});
    const server = doc({ [A]: { _: "TextNode", uuid: A, text: "server" } });
    const result = mergeStageMaps(base, local, server);
    expect(result.conflicts[0]).toMatchObject({ key: A, path: A, entityId: A, kind: "local-deleted" });
    expect(result.merged.objects[A]).toBeDefined();
  });

  it("reports order conflicts and preserves local additions", () => {
    const base = doc({ [A]: { _: "TextNode", uuid: A }, [B]: { _: "TextNode", uuid: B } }, [A, B]);
    const local = doc({ [A]: { _: "TextNode", uuid: A }, [B]: { _: "TextNode", uuid: B }, [C]: { _: "TextNode", uuid: C } }, [C, A, B]);
    const server = doc({ [A]: { _: "TextNode", uuid: A }, [B]: { _: "TextNode", uuid: B } }, [B, A]);
    const result = mergeStageMaps(base, local, server);
    expect(result.conflicts.some((item) => item.kind === "order")).toBe(true);
    expect(result.merged.order).toContain(C);
  });

  it("turns blocked local changes into locked conflicts", () => {
    const base = doc({ [A]: { _: "TextNode", uuid: A, text: "base" } });
    const local = doc({ [A]: { _: "TextNode", uuid: A, text: "local" } });
    const result = mergeStageMaps(base, local, base, { blockedObjectIds: new Set([A]) });
    expect(result.conflicts[0]).toMatchObject({ entityId: A, kind: "locked" });
    expect((result.merged.objects[A] as { text: string }).text).toBe("base");

    const server = doc({ [A]: { _: "TextNode", uuid: A, text: "server" } });
    const bothChanged = mergeStageMaps(base, local, server, { blockedObjectIds: new Set([A]) });
    expect(bothChanged.conflicts[0]).toMatchObject({
      entityId: A,
      key: `${A}/text`,
      kind: "locked",
      localValue: "local",
      serverValue: "server",
    });
    expect((bothChanged.merged.objects[A] as { text: string }).text).toBe("server");
  });
});

describe("ElementLockManager", () => {
  const holder = { sessionId: "s1", userId: "u1", name: "Alice", color: "#f00" };
  const other = { sessionId: "s2", userId: "u2", name: "Bob", color: "#00f" };

  it("denies other sessions and expires after ttl", () => {
    const manager = new ElementLockManager();
    const first = manager.acquire("room", holder, [A], 1000, 100);
    expect(first.granted).toEqual([A]);
    const denied = manager.acquire("room", other, [A], 1000, 200);
    expect(denied.denied).toHaveLength(1);
    expect(denied.denied[0].holder.name).toBe("Alice");
    const expired = manager.acquire("room", other, [A], 1000, 1200);
    expect(expired.granted).toEqual([A]);
  });

  it("releases on session release", () => {
    const manager = new ElementLockManager();
    manager.acquire("room", holder, [A], 10_000, Date.now());
    expect(manager.releaseSession("room", "s1")).toBe(true);
    expect(manager.checkLocked("room", "s2", [A])).toEqual([]);
  });
});
