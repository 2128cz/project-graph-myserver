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
