import { create as createDiffPatcher, type Delta } from "jsondiffpatch";

export interface StageMapDoc {
  objects: Record<string, unknown>;
  order: string[];
}

const diffPatcher = createDiffPatcher({
  objectHash: (obj: unknown) => {
    if (obj && typeof obj === "object" && "uuid" in obj && typeof (obj as { uuid: unknown }).uuid === "string") {
      return (obj as { uuid: string }).uuid;
    }
    return undefined;
  },
  arrays: { detectMove: true, includeValueOnMove: false },
});

export function isStageMapDoc(value: unknown): value is StageMapDoc {
  if (!value || typeof value !== "object") return false;
  const doc = value as StageMapDoc;
  return (
    typeof doc.objects === "object" &&
    doc.objects !== null &&
    !Array.isArray(doc.objects) &&
    Array.isArray(doc.order) &&
    doc.order.every((item) => typeof item === "string")
  );
}

export function cloneStageMap(doc: StageMapDoc): StageMapDoc {
  return {
    objects: structuredClone(doc.objects),
    order: [...doc.order],
  };
}

const MAX_DELTA_DEPTH = 64;
const MAX_DELTA_KEYS = 100_000;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * jsondiffpatch 的 patch 在遇到形状不合法的 delta 时可能陷入异常行为（实测会持续分配内存直至 OOM），
 * 因此必须先递归校验 delta 结构。
 */
export function isValidDelta(value: unknown, depth = 0): boolean {
  if (depth > MAX_DELTA_DEPTH) return false;
  if (Array.isArray(value)) {
    if (value.length === 0 || value.length > 3) return false;
    if (value.length <= 2) return true;
    const flag = value[2];
    if (flag === 0) return true;
    if (flag === 2) return typeof value[0] === "string";
    if (flag === 3) return typeof value[1] === "number";
    return false;
  }
  if (isPlainObject(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0 || entries.length > MAX_DELTA_KEYS) return false;
    for (const [key, child] of entries) {
      if (key === "_t" && typeof child === "string") continue;
      if (!isValidDelta(child, depth + 1)) return false;
    }
    return true;
  }
  return false;
}

export function diffStageMap(left: StageMapDoc, right: StageMapDoc): Delta | undefined {
  return diffPatcher.diff(left, right);
}

export function patchStageMap(doc: StageMapDoc, delta: unknown): StageMapDoc {
  if (!isValidDelta(delta)) {
    throw new Error("Invalid delta");
  }
  const next = cloneStageMap(doc);
  const patched = diffPatcher.patch(next, delta as Delta) as StageMapDoc;
  if (!isStageMapDoc(patched)) {
    throw new Error("Invalid stage map after patch");
  }
  return patched;
}

function getSerializedUuid(value: unknown): string | null {
  return isPlainObject(value) && typeof value._ === "string" && typeof value.uuid === "string" ? value.uuid : null;
}

/**
 * 修复旧版客户端 stageArrayToMap 丢弃顶层 `$` 引用造成的嵌套模型未入 objects/order 问题：
 * 将内联在父模型里的带 uuid 序列化对象提取为 objects 根对象，并把原位置改写为 `$u` 引用。
 */
export function normalizeStageMapDoc(input: StageMapDoc): StageMapDoc {
  const sourceObjects = isPlainObject(input.objects) ? input.objects : {};
  const order: string[] = [];
  const orderSet = new Set<string>();
  for (const uuid of input.order) {
    if (typeof uuid === "string" && !orderSet.has(uuid)) {
      orderSet.add(uuid);
      order.push(uuid);
    }
  }
  const objects: Record<string, unknown> = {};
  const inProgress = new Set<string>();

  function ensureOrder(uuid: string) {
    if (!orderSet.has(uuid)) {
      orderSet.add(uuid);
      order.push(uuid);
    }
  }

  function defineRoot(uuid: string, raw: unknown): unknown {
    if (uuid in objects) return objects[uuid];
    ensureOrder(uuid);
    if (inProgress.has(uuid)) return { $u: uuid };
    inProgress.add(uuid);
    const rewritten = rewriteValue(raw, true);
    inProgress.delete(uuid);
    objects[uuid] = rewritten;
    return rewritten;
  }

  function rewriteValue(value: unknown, root: boolean): unknown {
    if (Array.isArray(value)) return value.map((item) => rewriteValue(item, false));
    if (!isPlainObject(value)) return value;
    if ("$u" in value && typeof value.$u === "string" && Object.keys(value).length === 1) {
      return { $u: value.$u };
    }
    const modelUuid = getSerializedUuid(value);
    if (modelUuid) {
      if (!root) {
        if (!(modelUuid in objects)) defineRoot(modelUuid, value);
        else ensureOrder(modelUuid);
        return { $u: modelUuid };
      }
      const result: Record<string, unknown> = {};
      for (const [key, child] of Object.entries(value)) {
        if (key === "customData" && value._ === "ExtensionEntity") {
          result[key] = structuredClone(child);
        } else if (key === "_" || key === "uuid") {
          result[key] = child;
        } else {
          result[key] = rewriteValue(child, false);
        }
      }
      return result;
    }
    const result: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      result[key] =
        key === "customData" && value._ === "ExtensionEntity" ? structuredClone(child) : rewriteValue(child, false);
    }
    return result;
  }

  for (const [key, value] of Object.entries(sourceObjects)) {
    const uuid = getSerializedUuid(value) ?? key;
    defineRoot(uuid, value);
  }
  const validOrder = order.filter((uuid) => uuid in objects);
  return { objects, order: validOrder };
}

export interface DanglingStageRef {
  path: string;
  uuid: string;
}

export function findDanglingStageRefs(doc: StageMapDoc): DanglingStageRef[] {
  const dangling: DanglingStageRef[] = [];
  const objects = isPlainObject(doc.objects) ? doc.objects : {};
  const visit = (value: unknown, path: string) => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${path}/${index}`));
      return;
    }
    if (!isPlainObject(value)) return;
    if ("$u" in value && typeof value.$u === "string" && Object.keys(value).length === 1) {
      if (!(value.$u in objects)) dangling.push({ path, uuid: value.$u });
      return;
    }
    for (const [key, child] of Object.entries(value)) {
      if (key === "customData" && value._ === "ExtensionEntity") continue;
      visit(child, `${path}/${key}`);
    }
  };
  for (const [uuid, value] of Object.entries(objects)) {
    visit(value, `objects/${uuid}`);
  }
  return dangling;
}
