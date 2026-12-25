import { describe, expect, it } from "vitest";
import {
  applyRedoOperation,
  applyUndoOperation,
  diffOperationChanges,
  type OperationRecord,
} from "../src/rooms/operationStack";
import type { StageMapDoc } from "../src/rooms/stageMap";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const S = "44444444-4444-4444-8444-444444444444";

function node(uuid: string, text = uuid) {
  return { _: "TextNode", uuid, text };
}

function syncAssociation(uuid: string, members: string[]) {
  return {
    _: "SyncAssociation",
    uuid,
    keys: ["text", "color", "details"],
    associationList: members.map((member) => ({ $u: member })),
  };
}

function editOperation(before: StageMapDoc, after: StageMapDoc): OperationRecord {
  const diff = diffOperationChanges(before, after);
  return {
    seq: 1,
    opId: "op",
    actorId: "alice",
    timestamp: 0,
    action: "edit",
    changes: diff.changes,
    orderBefore: diff.orderBefore,
    orderAfter: diff.orderAfter,
  };
}

describe("operation stack undo with association updates", () => {
  it("undoes adding a twin to an existing SyncAssociation without removing the association", () => {
    const before: StageMapDoc = {
      objects: {
        [A]: node(A, "same"),
        [B]: node(B, "same"),
        [S]: syncAssociation(S, [A, B]),
      },
      order: [A, B, S],
    };
    const after: StageMapDoc = {
      objects: {
        [A]: node(A, "same"),
        [B]: node(B, "same"),
        [C]: node(C, "same"),
        [S]: syncAssociation(S, [A, B, C]),
      },
      order: [A, B, S, C],
    };

    const undone = applyUndoOperation(after, editOperation(before, after));
    expect(undone.stage.objects[S]).toEqual(syncAssociation(S, [A, B]));
    expect(undone.stage.objects[C]).toBeUndefined();
    expect(undone.stage.objects[A]).toEqual(node(A, "same"));
    expect(undone.stage.objects[B]).toEqual(node(B, "same"));

    const redone = applyRedoOperation(undone.stage, undone.undoRecord);
    expect(redone.stage.objects[S]).toEqual(syncAssociation(S, [A, B, C]));
    expect(redone.stage.objects[C]).toEqual(node(C, "same"));
  });

  it("undoes creating the first twin pair and redoes both the node and association", () => {
    const before: StageMapDoc = { objects: { [A]: node(A, "same") }, order: [A] };
    const after: StageMapDoc = {
      objects: {
        [A]: node(A, "same"),
        [B]: node(B, "same"),
        [S]: syncAssociation(S, [A, B]),
      },
      order: [A, B, S],
    };

    const undone = applyUndoOperation(after, editOperation(before, after));
    expect(undone.stage.objects).toEqual({ [A]: node(A, "same") });
    expect(undone.stage.order).toEqual([A]);

    const redone = applyRedoOperation(undone.stage, undone.undoRecord);
    expect(redone.stage.objects).toEqual(after.objects);
    expect(redone.stage.order).toEqual(after.order);
  });
});
