import { deepEqual } from "./stageMerge";
import type { StageMapDoc } from "./stageMap";

export type ObjectChange =
  | { kind: "add"; uuid: string; after: unknown }
  | { kind: "remove"; uuid: string; before: unknown }
  | { kind: "update"; uuid: string; before: unknown; after: unknown };

export interface SkippedOperationChange {
  uuid: string;
  path?: string;
  reason: string;
}

export interface OperationUndoRecord {
  changes: ObjectChange[];
  orderBefore?: string[];
  orderAfter?: string[];
  skipped: SkippedOperationChange[];
  cascaded: string[];
}

export interface OperationRecord {
  seq: number;
  opId: string;
  actorId: string;
  timestamp: number;
  action: "edit" | "undo" | "redo";
  targetOpId?: string;
  changes: ObjectChange[];
  orderBefore?: string[];
  orderAfter?: string[];
  state?: "active" | "undone";
  undoneSeq?: number;
  undoRecord?: OperationUndoRecord;
  skipped?: SkippedOperationChange[];
  cascaded?: string[];
}

export interface UndoState {
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
  topUndoOpId?: string;
  topRedoOpId?: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRefValue(value: unknown): value is { $u: string } {
  return isPlainObject(value) && typeof value.$u === "string" && Object.keys(value).length === 1;
}

function containsRef(value: unknown, targetUuid: string): boolean {
  if (Array.isArray(value)) return value.some((item) => containsRef(item, targetUuid));
  if (!isPlainObject(value)) return false;
  if (isRefValue(value)) return value.$u === targetUuid;
  return Object.entries(value).some(
    ([key, child]) => key !== "customData" && containsRef(child, targetUuid),
  );
}

function isEmptyLeaf(value: unknown): boolean {
  return isPlainObject(value) && Object.keys(value).length === 0;
}

function setBySegments(root: Record<string, unknown>, segments: string[], value: unknown, remove: boolean): void {
  let current: Record<string, unknown> = root;
  for (let i = 0; i < segments.length - 1; i++) {
    const segment = segments[i];
    const next = current[segment];
    if (!isPlainObject(next)) {
      if (remove) return;
      current[segment] = {};
    }
    current = current[segment] as Record<string, unknown>;
  }
  const last = segments[segments.length - 1];
  if (remove) delete current[last];
  else current[last] = structuredClone(value);
}

function getBySegments(root: unknown, segments: string[]): unknown {
  let current: unknown = root;
  for (const segment of segments) {
    if (!isPlainObject(current) || !(segment in current)) return undefined;
    current = current[segment];
  }
  return current;
}

function collectLeafChanges(
  before: unknown,
  after: unknown,
  prefix: string[],
  output: { path: string[]; before: unknown; after: unknown }[],
): void {
  if (deepEqual(before, after)) return;
  if (isPlainObject(before) && isPlainObject(after) && !isRefValue(before) && !isRefValue(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const key of keys) {
      collectLeafChanges(before[key], after[key], [...prefix, key], output);
    }
    return;
  }
  if (before === undefined && isEmptyLeaf(after)) return;
  output.push({ path: prefix, before, after });
}

function applyReverseLeafPatch(
  current: unknown,
  originalBefore: unknown,
  originalAfter: unknown,
  uuid: string,
  skipped: SkippedOperationChange[],
): { value: unknown; changed: boolean } {
  const working = structuredClone(current);
  if (!isPlainObject(working)) {
    if (!deepEqual(current, originalAfter))
      skipped.push({ uuid, reason: "对象已被他人修改" });
    return { value: current, changed: false };
  }
  const leaves: { path: string[]; before: unknown; after: unknown }[] = [];
  collectLeafChanges(originalBefore, originalAfter, [], leaves);
  let changed = false;
  for (const leaf of leaves) {
    if (leaf.path.length === 0) {
      if (!deepEqual(working, originalAfter)) {
        skipped.push({ uuid, reason: "对象已被他人修改" });
        continue;
      }
      return { value: structuredClone(originalBefore), changed: true };
    }
    const currentValue = getBySegments(working, leaf.path);
    if (!deepEqual(currentValue, leaf.after)) {
      skipped.push({ uuid, path: leaf.path.join("/"), reason: "字段已被他人修改" });
      continue;
    }
    if (leaf.before === undefined) setBySegments(working, leaf.path, undefined, true);
    else setBySegments(working, leaf.path, leaf.before, false);
    changed = true;
  }
  return { value: working, changed };
}

export function diffOperationChanges(
  before: StageMapDoc,
  after: StageMapDoc,
): {
  changes: ObjectChange[];
  orderBefore?: string[];
  orderAfter?: string[];
} {
  const changes: ObjectChange[] = [];
  const uuids = new Set([...Object.keys(before.objects), ...Object.keys(after.objects)]);
  for (const uuid of uuids) {
    const beforeObject = before.objects[uuid];
    const afterObject = after.objects[uuid];
    if (deepEqual(beforeObject, afterObject)) continue;
    if (beforeObject === undefined) {
      changes.push({ kind: "add", uuid, after: structuredClone(afterObject) });
    } else if (afterObject === undefined) {
      changes.push({ kind: "remove", uuid, before: structuredClone(beforeObject) });
    } else {
      changes.push({
        kind: "update",
        uuid,
        before: structuredClone(beforeObject),
        after: structuredClone(afterObject),
      });
    }
  }
  const orderChanged = !deepEqual(before.order, after.order);
  return {
    changes,
    ...(orderChanged ? { orderBefore: [...before.order], orderAfter: [...after.order] } : {}),
  };
}

function mergeOrderWithReference(
  currentOrder: string[],
  objects: Record<string, unknown>,
  restoredIds: Set<string>,
  referenceOrder: string[] | undefined,
): string[] {
  const result = currentOrder.filter((uuid, index) => uuid in objects && currentOrder.indexOf(uuid) === index);
  for (const uuid of Object.keys(objects)) {
    if (!result.includes(uuid)) result.push(uuid);
  }
  if (!referenceOrder || referenceOrder.length === 0) return result;
  const restoreList = referenceOrder.filter((uuid) => restoredIds.has(uuid));
  for (const uuid of restoredIds) {
    if (!restoreList.includes(uuid)) restoreList.push(uuid);
  }
  for (const uuid of restoreList) {
    const existingIndex = result.indexOf(uuid);
    if (existingIndex >= 0) result.splice(existingIndex, 1);
    const refIndex = referenceOrder.indexOf(uuid);
    let insertAt = result.length;
    if (refIndex >= 0) {
      let foundNext = false;
      for (let i = refIndex + 1; i < referenceOrder.length; i++) {
        const idx = result.indexOf(referenceOrder[i]);
        if (idx >= 0) {
          insertAt = idx;
          foundNext = true;
          break;
        }
      }
      if (!foundNext) {
        for (let i = refIndex - 1; i >= 0; i--) {
          const idx = result.indexOf(referenceOrder[i]);
          if (idx >= 0) {
            insertAt = idx + 1;
            break;
          }
        }
      }
    }
    result.splice(insertAt, 0, uuid);
  }
  if (referenceOrder.length > 0) {
    const referenced = new Set(referenceOrder);
    const reordered = result.filter((uuid) => referenced.has(uuid));
    const unreferenced = result.filter((uuid) => !referenced.has(uuid));
    const referenceIndex = new Map(referenceOrder.map((uuid, index) => [uuid, index]));
    reordered.sort((a, b) => (referenceIndex.get(a) ?? 0) - (referenceIndex.get(b) ?? 0));
    return [...reordered, ...unreferenced];
  }
  return result;
}

function cascadeRemoveObjects(
  objects: Record<string, unknown>,
  initialIds: string[],
  revertibleIds: Set<string>,
  inverseChanges: ObjectChange[],
  cascaded: string[],
): Set<string> {
  const removed = new Set<string>();
  const pending = [...initialIds];
  while (pending.length > 0) {
    const uuid = pending.shift()!;
    if (removed.has(uuid) || !(uuid in objects)) continue;
    const before = structuredClone(objects[uuid]);
    delete objects[uuid];
    removed.add(uuid);
    inverseChanges.push({ kind: "remove", uuid, before });
    for (const [refId, refObject] of Object.entries(objects)) {
      if (removed.has(refId)) continue;
      // 本次操作记录了字段回滚的对象（例如更新后的孪生关系），
      // 它对新增对象的引用会由反向补丁移除，不能整对象级联删除。
      if (revertibleIds.has(refId)) continue;
      if (!isPlainObject(refObject) || !containsRef(refObject, uuid)) continue;
      if (refObject._ === "Section" && Array.isArray(refObject.children)) continue;
      pending.push(refId);
    }
  }
  for (const [sectionId, section] of Object.entries(objects)) {
    if (revertibleIds.has(sectionId)) continue;
    if (!isPlainObject(section) || section._ !== "Section" || !Array.isArray(section.children)) continue;
    const nextChildren = section.children.filter((child) => !(isRefValue(child) && removed.has(child.$u)));
    if (nextChildren.length === section.children.length) continue;
    const before = structuredClone(section);
    const after = structuredClone(section);
    after.children = nextChildren;
    objects[sectionId] = after;
    inverseChanges.push({ kind: "update", uuid: sectionId, before, after });
    if (!cascaded.includes(sectionId)) cascaded.push(sectionId);
  }
  for (const uuid of removed) {
    if (!cascaded.includes(uuid)) cascaded.push(uuid);
  }
  return removed;
}

export function applyUndoOperation(
  stage: StageMapDoc,
  op: OperationRecord,
): { stage: StageMapDoc; undoRecord: OperationUndoRecord } {
  const objects = structuredClone(stage.objects);
  const order = [...stage.order];
  const inverseChanges: ObjectChange[] = [];
  const skipped: SkippedOperationChange[] = [];
  const cascaded: string[] = [];
  const restoredIds = new Set<string>();

  const addedIds = op.changes.filter((change) => change.kind === "add").map((change) => change.uuid);
  const revertibleIds = new Set(
    op.changes.filter((change) => change.kind !== "add").map((change) => change.uuid),
  );
  cascadeRemoveObjects(objects, addedIds, revertibleIds, inverseChanges, cascaded);

  for (const change of op.changes) {
    if (change.kind === "update") {
      const current = objects[change.uuid];
      if (current === undefined) {
        skipped.push({ uuid: change.uuid, reason: "对象已不存在" });
        continue;
      }
      const result = applyReverseLeafPatch(current, change.before, change.after, change.uuid, skipped);
      if (result.changed) {
        inverseChanges.push({
          kind: "update",
          uuid: change.uuid,
          before: structuredClone(current),
          after: structuredClone(result.value),
        });
        objects[change.uuid] = result.value;
      }
    } else if (change.kind === "remove") {
      if (change.uuid in objects) {
        skipped.push({ uuid: change.uuid, reason: "对象已被他人重新创建" });
        continue;
      }
      objects[change.uuid] = structuredClone(change.before);
      restoredIds.add(change.uuid);
      inverseChanges.push({ kind: "add", uuid: change.uuid, after: structuredClone(change.before) });
    }
  }

  const nextOrder = mergeOrderWithReference(order, objects, restoredIds, op.orderBefore);
  const nextStage: StageMapDoc = { objects, order: nextOrder };
  return {
    stage: nextStage,
    undoRecord: {
      changes: inverseChanges,
      orderBefore: order,
      orderAfter: nextOrder,
      skipped,
      cascaded,
    },
  };
}

export function applyRedoOperation(
  stage: StageMapDoc,
  undoRecord: OperationUndoRecord,
): { stage: StageMapDoc; skipped: SkippedOperationChange[]; changes: ObjectChange[]; orderBefore?: string[]; orderAfter?: string[] } {
  const objects = structuredClone(stage.objects);
  const order = [...stage.order];
  const skipped: SkippedOperationChange[] = [];
  const changes: ObjectChange[] = [];
  const restoredIds = new Set<string>();

  for (let i = undoRecord.changes.length - 1; i >= 0; i--) {
    const change = undoRecord.changes[i];
    if (change.kind === "remove") {
      if (change.uuid in objects) {
        skipped.push({ uuid: change.uuid, reason: "对象已被他人重新创建" });
        continue;
      }
      objects[change.uuid] = structuredClone(change.before);
      restoredIds.add(change.uuid);
      changes.push({ kind: "add", uuid: change.uuid, after: structuredClone(change.before) });
    } else if (change.kind === "add") {
      const current = objects[change.uuid];
      if (current === undefined) {
        skipped.push({ uuid: change.uuid, reason: "对象已不存在" });
        continue;
      }
      if (!deepEqual(current, change.after)) {
        skipped.push({ uuid: change.uuid, reason: "对象已被他人修改" });
        continue;
      }
      delete objects[change.uuid];
      changes.push({ kind: "remove", uuid: change.uuid, before: structuredClone(current) });
    } else if (change.kind === "update") {
      const current = objects[change.uuid];
      if (current === undefined) {
        skipped.push({ uuid: change.uuid, reason: "对象已不存在" });
        continue;
      }
      const result = applyReverseLeafPatch(current, change.before, change.after, change.uuid, skipped);
      if (result.changed) {
        changes.push({
          kind: "update",
          uuid: change.uuid,
          before: structuredClone(current),
          after: structuredClone(result.value),
        });
        objects[change.uuid] = result.value;
      }
    }
  }

  const nextOrder = mergeOrderWithReference(order, objects, restoredIds, undoRecord.orderBefore);
  return {
    stage: { objects, order: nextOrder },
    skipped,
    changes,
    orderBefore: order,
    orderAfter: nextOrder,
  };
}

export function findEditableStack(operations: OperationRecord[], actorId: string): OperationRecord[] {
  return operations.filter((op) => op.action === "edit" && op.actorId === actorId);
}

export function getUndoStateFor(operations: OperationRecord[], actorId: string): UndoState {
  const stack = findEditableStack(operations, actorId);
  const active = stack.filter((op) => (op.state ?? "active") === "active");
  const undone = stack
    .filter((op) => op.state === "undone")
    .sort((a, b) => (b.undoneSeq ?? b.seq) - (a.undoneSeq ?? a.seq));
  const topUndo = active.length > 0 ? active[active.length - 1] : undefined;
  const topRedo = undone.length > 0 ? undone[0] : undefined;
  return {
    canUndo: Boolean(topUndo),
    canRedo: Boolean(topRedo),
    undoCount: active.length,
    redoCount: undone.length,
    ...(topUndo ? { topUndoOpId: topUndo.opId } : {}),
    ...(topRedo ? { topRedoOpId: topRedo.opId } : {}),
  };
}
