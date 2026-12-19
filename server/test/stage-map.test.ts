import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { AuthUser } from "../src/auth/session";
import { RoomError, RoomManager } from "../src/rooms/RoomManager";
import { diffStageMap, findDanglingStageRefs, normalizeStageMapDoc, type StageMapDoc } from "../src/rooms/stageMap";

const OWNER: AuthUser = { id: "user-owner", email: "owner@example.com", name: "Owner" };
const SECTION = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const EDGE = "33333333-3333-4333-8333-333333333333";
const MISSING = "44444444-4444-4444-8444-444444444444";

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "pg-stage-map-test-"));
}

function createRoomManager(dataDir: string) {
  return new RoomManager(dataDir);
}

const BROKEN_DOC: StageMapDoc = {
  objects: {
    [SECTION]: {
      _: "Section",
      uuid: SECTION,
      children: [{ _: "TextNode", uuid: CHILD, text: "inside" }],
    },
    [EDGE]: {
      _: "LineEdge",
      uuid: EDGE,
      associationList: [{ $u: CHILD }, { $u: CHILD }],
    },
  },
  order: [SECTION, EDGE],
};

describe("stage map reference integrity", () => {
  it("normalizes inline nested models from legacy documents", () => {
    expect(findDanglingStageRefs(BROKEN_DOC).map((item) => item.uuid)).toEqual([CHILD, CHILD]);
    const normalized = normalizeStageMapDoc(BROKEN_DOC);
    expect(normalized.order).toEqual([SECTION, EDGE, CHILD]);
    expect(normalized.objects[CHILD]).toEqual({ _: "TextNode", uuid: CHILD, text: "inside" });
    expect(normalized.objects[SECTION]).toEqual({
      _: "Section",
      uuid: SECTION,
      children: [{ $u: CHILD }],
    });
    expect(findDanglingStageRefs(normalized)).toEqual([]);
  });

  it("normalizes and rejects dangling refs when creating rooms", () => {
    const manager = createRoomManager(makeTempDir());
    const created = manager.createRoom(OWNER, {
      stage: BROKEN_DOC,
      tags: [],
      references: { sections: {}, files: [] },
    });
    expect(created.data.stage.order).toContain(CHILD);
    expect(findDanglingStageRefs(created.data.stage)).toEqual([]);

    expect(() =>
      manager.createRoom(OWNER, {
        stage: {
          objects: {
            [EDGE]: { _: "LineEdge", uuid: EDGE, associationList: [{ $u: MISSING }, { $u: MISSING }] },
          },
          order: [EDGE],
        },
        tags: [],
        references: { sections: {}, files: [] },
      }),
    ).toThrow(RoomError);
  });

  it("rejects ops that introduce dangling uuid references", () => {
    const manager = createRoomManager(makeTempDir());
    const base: StageMapDoc = {
      objects: { [CHILD]: { _: "TextNode", uuid: CHILD, text: "A" } },
      order: [CHILD],
    };
    const room = manager.createRoom(OWNER, {
      stage: base,
      tags: [],
      references: { sections: {}, files: [] },
    });
    const next: StageMapDoc = {
      objects: {
        ...base.objects,
        [EDGE]: { _: "LineEdge", uuid: EDGE, associationList: [{ $u: CHILD }, { $u: MISSING }] },
      },
      order: [CHILD, EDGE],
    };
    const result = manager.applyOp(room.roomId, OWNER.id, 0, diffStageMap(base, next), "s1", "op-bad");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain(MISSING);
    expect(manager.getRoom(room.roomId)?.version).toBe(0);
    expect(manager.getRoom(room.roomId)?.data.stage).toEqual(base);
  });

  it("repairs broken room files when loading from disk", () => {
    const dataDir = makeTempDir();
    const roomsDir = path.join(dataDir, "rooms");
    fs.mkdirSync(roomsDir, { recursive: true });
    const roomId = "55555555-5555-4555-8555-555555555555";
    fs.writeFileSync(
      path.join(roomsDir, `${roomId}.json`),
      JSON.stringify({
        roomId,
        inviteCode: "ABCDEFGH",
        ownerId: OWNER.id,
        version: 1,
        stage: BROKEN_DOC,
        tags: [],
        references: { sections: {}, files: [] },
        members: [{ userId: OWNER.id, role: "owner", name: OWNER.name, email: OWNER.email }],
        createdAt: 1,
        updatedAt: 1,
        title: "broken",
        description: "",
        roomCode: "r-broken",
        listed: false,
        inviteRequired: true,
        passwordHash: null,
        defaultRole: "viewer",
        editPolicy: "invite",
        editRequests: [],
      }),
    );
    const manager = new RoomManager(dataDir);
    const room = manager.getRoom(roomId);
    expect(room).toBeTruthy();
    expect(room?.data.stage.order).toContain(CHILD);
    expect(findDanglingStageRefs(room!.data.stage)).toEqual([]);
  });
});
