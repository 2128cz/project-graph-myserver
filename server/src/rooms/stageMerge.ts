import { cloneStageMap, isStageMapDoc, type StageMapDoc } from "./stageMap";

export type MergeConflictKind =
  | "modified"
  | "local-deleted"
  | "server-deleted"
  | "both-added"
  | "order"
  | "locked";

export type MergeWinner = "local" | "server";
export type MergeReason = "owner" | "first-come" | "minimal" | "locked";

export interface MergeConflict {
  key: string;
  entityId: string | null;
  entityType: string | null;
  path: string;
  kind: MergeConflictKind;
  baseValue: unknown;
  localValue: unknown;
  serverValue: unknown;
  winner?: MergeWinner;
  reason?: MergeReason;
}

export interface StageMergeResult {
  merged: StageMapDoc;
  conflicts: MergeConflict[];
  appliedLocalPaths: string[];
}

export interface StageMergeOptions {
  blockedObjectIds?: Set<string>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) return false;
    for (let i = 0; i < left.length; i++) {
      if (!deepEqual(left[i], right[i])) return false;
    }
    return true;
  }
  if (isPlainObject(left) && isPlainObject(right)) {
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    if (leftKeys.length !== rightKeys.length) return false;
    for (const key of leftKeys) {
      if (!(key in right) || !deepEqual(left[key], right[key])) return false;
    }
    return true;
  }
  return false;
}

function entityTypeOf(value: unknown): string | null {
  if (isPlainObject(value) && typeof value._ === "string") return value._;
  return null;
}

interface MergeContext {
  conflicts: MergeConflict[];
  appliedLocalPaths: Set<string>;
  entityId: string | null;
  entityType: string | null;
  blocked: boolean;
}

function addConflict(
  ctx: MergeContext,
  path: string,
  kind: MergeConflictKind,
  baseValue: unknown,
  localValue: unknown,
  serverValue: unknown,
) {
  const fullPath = ctx.entityId ? (path ? `${ctx.entityId}/${path}` : ctx.entityId) : path;
  const key = fullPath;
  if (ctx.conflicts.some((item) => item.key === key)) return;
  ctx.conflicts.push({
    key,
    entityId: ctx.entityId,
    entityType: ctx.entityType,
    path: fullPath,
    kind,
    baseValue,
    localValue,
    serverValue,
  });
}

function mergeValue(
  base: unknown,
  local: unknown,
  server: unknown,
  path: string,
  ctx: MergeContext,
): unknown {
  if (deepEqual(local, server)) return structuredClone(local);
  const localChanged = !deepEqual(base, local);
  const serverChanged = !deepEqual(base, server);
  if (!localChanged) return structuredClone(server);

  if (isPlainObject(local) && isPlainObject(server) && (isPlainObject(base) || base === undefined)) {
    const baseObject = isPlainObject(base) ? base : {};
    const localObject = local;
    const serverObject = server;
    const keys = new Set([...Object.keys(baseObject), ...Object.keys(localObject), ...Object.keys(serverObject)]);
    const result: Record<string, unknown> = {};
    for (const key of keys) {
      const childPath = path ? `${path}/${key}` : key;
      const value = mergeValue(baseObject[key], localObject[key], serverObject[key], childPath, ctx);
      if (value !== undefined) result[key] = value;
    }
    return result;
  }

  if (ctx.blocked) {
    addConflict(ctx, path, "locked", base, local, server);
    return structuredClone(server);
  }
  if (!serverChanged) {
    ctx.appliedLocalPaths.add(ctx.entityId ? `${ctx.entityId}/${path}` : path);
    return structuredClone(local);
  }

  const kind: MergeConflictKind =
    base === undefined
      ? "both-added"
      : local === undefined
        ? "local-deleted"
        : server === undefined
          ? "server-deleted"
          : "modified";
  addConflict(ctx, path, kind, base, local, server);
  return structuredClone(server);
}

function mergeObject(
  base: unknown,
  local: unknown,
  server: unknown,
  uuid: string,
  blocked: boolean,
  conflicts: MergeConflict[],
  appliedLocalPaths: Set<string>,
): unknown {
  const ctx: MergeContext = {
    conflicts,
    appliedLocalPaths,
    entityId: uuid,
    entityType: entityTypeOf(local) ?? entityTypeOf(server) ?? entityTypeOf(base),
    blocked,
  };
  if (base === undefined) {
    if (local === undefined) return structuredClone(server);
    if (server === undefined) {
      if (blocked) {
        addConflict(ctx, "", "locked", base, local, server);
        return undefined;
      }
      appliedLocalPaths.add(uuid);
      return structuredClone(local);
    }
    return mergeValue({}, local, server, "", ctx);
  }
  if (local === undefined || server === undefined) {
    return mergeValue(base, local, server, "", ctx);
  }
  return mergeValue(base, local, server, "", ctx);
}

function insertLocalAdditions(localOrder: string[], baseOrder: string[], target: string[]): string[] {
  const result = [...target];
  const baseSet = new Set(baseOrder);
  const targetSet = new Set(result.map((uuid) => String(uuid)));
  for (const uuid of localOrder) {
    if (baseSet.has(uuid) || targetSet.has(uuid)) continue;
    const localIndex = localOrder.indexOf(uuid);
    let inserted = false;
    for (let i = localIndex - 1; i >= 0; i--) {
      const anchorIndex = result.indexOf(localOrder[i]);
      if (anchorIndex >= 0) {
        result.splice(anchorIndex + 1, 0, uuid);
        inserted = true;
        break;
      }
    }
    if (!inserted) {
      for (let i = localIndex + 1; i < localOrder.length; i++) {
        const anchorIndex = result.indexOf(localOrder[i]);
        if (anchorIndex >= 0) {
          result.splice(anchorIndex, 0, uuid);
          inserted = true;
          break;
        }
      }
    }
    if (!inserted) result.push(uuid);
    targetSet.add(uuid);
  }
  return result;
}

function mergeOrder(base: string[], local: string[], server: string[]): { order: string[]; conflict?: { base: string[]; local: string[]; server: string[] } } {
  if (deepEqual(local, server)) return { order: [...local] };
  const localChanged = !deepEqual(base, local);
  const serverChanged = !deepEqual(base, server);
  if (localChanged && serverChanged && !deepEqual(local, server)) {
    return {
      order: insertLocalAdditions(local, base, server),
      conflict: { base: [...base], local: [...local], server: [...server] },
    };
  }
  return { order: localChanged ? [...local] : [...server] };
}

export function mergeStageMaps(
  baseInput: StageMapDoc,
  localInput: StageMapDoc,
  serverInput: StageMapDoc,
  options: StageMergeOptions = {},
): StageMergeResult {
  if (!isStageMapDoc(baseInput) || !isStageMapDoc(localInput) || !isStageMapDoc(serverInput)) {
    throw new Error("Invalid stage map input");
  }
  const base = cloneStageMap(baseInput);
  const local = cloneStageMap(localInput);
  const server = cloneStageMap(serverInput);
  const conflicts: MergeConflict[] = [];
  const appliedLocalPaths = new Set<string>();
  const blocked = options.blockedObjectIds ?? new Set<string>();
  const mergedObjects: Record<string, unknown> = {};

  const uuids = new Set([...Object.keys(base.objects), ...Object.keys(local.objects), ...Object.keys(server.objects)]);
  for (const uuid of uuids) {
    const value = mergeObject(
      base.objects[uuid],
      local.objects[uuid],
      server.objects[uuid],
      uuid,
      blocked.has(uuid),
      conflicts,
      appliedLocalPaths,
    );
    if (value !== undefined) mergedObjects[uuid] = value;
  }

  const mergedOrderResult = mergeOrder(base.order, local.order, server.order);
  if (mergedOrderResult.conflict) {
    conflicts.push({
      key: "order",
      entityId: null,
      entityType: "order",
      path: "order",
      kind: "order",
      baseValue: mergedOrderResult.conflict.base,
      localValue: mergedOrderResult.conflict.local,
      serverValue: mergedOrderResult.conflict.server,
    });
  }

  const order = mergedOrderResult.order.filter((uuid) => uuid in mergedObjects);
  for (const uuid of Object.keys(mergedObjects)) {
    if (!order.includes(uuid)) order.push(uuid);
  }

  return {
    merged: { objects: mergedObjects, order },
    conflicts,
    appliedLocalPaths: [...appliedLocalPaths],
  };
}

export function diffPaths(left: unknown, right: unknown, prefix: string, output: Set<string>): void {
  if (deepEqual(left, right)) return;
  if (isPlainObject(left) && isPlainObject(right)) {
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    for (const key of keys) {
      const childPrefix = prefix ? `${prefix}/${key}` : key;
      diffPaths(left[key], right[key], childPrefix, output);
    }
    return;
  }
  if (prefix) output.add(prefix);
}

export function changedStagePaths(left: StageMapDoc, right: StageMapDoc): string[] {
  const paths = new Set<string>();
  diffPaths(left.objects, right.objects, "objects", paths);
  if (!deepEqual(left.order, right.order)) paths.add("order");
  return [...paths];
}

export function objectIdsFromPaths(paths: Iterable<string>): string[] {
  const ids = new Set<string>();
  for (const path of paths) {
    const parts = path.split("/");
    if (parts[0] === "objects" && parts[1]) ids.add(parts[1]);
    else if (path !== "objects" && !path.startsWith("objects/") && !path.startsWith("order")) {
      // 实体级 key（例如对象删除冲突的 uuid）
      const first = path.split("/")[0];
      if (first) ids.add(first);
    }
  }
  return [...ids];
}

export function getPathValue(doc: StageMapDoc, path: string): unknown {
  if (path === "order") return doc.order;
  const parts = path.split("/");
  let current: unknown = doc;
  for (const part of parts) {
    if (current == null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function isUnsafePathPart(part: string): boolean {
  return part === "__proto__" || part === "constructor" || part === "prototype";
}

export function setPathValue(doc: StageMapDoc, path: string, value: unknown, remove = false): void {
  const parts = path.split("/");
  if (parts.some(isUnsafePathPart)) return;
  if (path === "order" && Array.isArray(value)) {
    doc.order = value.filter((item): item is string => typeof item === "string");
    return;
  }
  let current: unknown = doc;
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    if (!isPlainObject(current)) return;
    const next = current[part];
    if (!isPlainObject(next) && !Array.isArray(next)) {
      if (remove) return;
      current[part] = {};
    }
    current = current[part];
  }
  if (!isPlainObject(current)) return;
  const last = parts[parts.length - 1];
  if (remove) delete current[last];
  else current[last] = structuredClone(value);
}
