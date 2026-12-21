import { z } from "zod";
import type { ChatMessage } from "../rooms/ChatStore";
import type { ElementLock, LockDenied } from "../rooms/ElementLockManager";
import type { CollabMember, CollabRole, EditRequest, ProjectReferences, RoomSummary } from "../rooms/Room";
import type { SkippedOperationChange, UndoState } from "../rooms/operationStack";
import type { StageMapDoc } from "../rooms/stageMap";

export type { ChatMessage, CollabMember, CollabRole, EditRequest, ProjectReferences, RoomSummary };

export interface CollabPresence {
  sessionId: string;
  userId: string;
  role: CollabRole;
  name: string;
  email: string;
  color: string;
}

export type MovePreviewRect = {
  uuid: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type ClientToServerMessage =
  | { type: "auth"; token: string }
  | { type: "join"; roomId: string }
  | { type: "op"; baseVersion: number; delta: unknown; opId: string }
  | { type: "cursor"; x: number | null; y: number | null }
  | { type: "cursor_chat"; x: number | null; y: number | null; text: string }
  | { type: "viewport"; x: number; y: number; scale: number; width?: number; height?: number }
  | { type: "preview"; kind: "move"; items: MovePreviewRect[] }
  | { type: "chat"; text: string }
  | { type: "view_invite"; targetSessionId?: string | null }
  | { type: "lock_acquire"; objectIds: string[]; requestId: string }
  | { type: "lock_renew"; objectIds: string[] }
  | { type: "lock_release"; objectIds: string[] }
  | { type: "undo"; requestId: string; targetOpId?: string | null }
  | { type: "redo"; requestId: string; targetOpId?: string | null }
  | { type: "ping" };

export type ServerToClientMessage =
  | {
      type: "joined";
      roomId: string;
      version: number;
      stage: StageMapDoc;
      tags: string[];
      references: ProjectReferences;
      members: CollabMember[];
      presences: CollabPresence[];
      you: CollabPresence;
      room: RoomSummary;
      editRequests: EditRequest[];
      chatHistory: ChatMessage[];
      locks?: ElementLock[];
      protocolVersion?: number;
      capabilities?: { locks?: boolean; reconcile?: boolean; undoStack?: boolean };
      ownUndoState?: UndoState;
    }
  | { type: "op"; version: number; delta: unknown; from: string; opId: string }
  | {
      type: "reject";
      baseVersion: number;
      serverVersion: number;
      reason: string;
      reasonKind?: "conflict" | "locked" | "rejected";
      stage?: StageMapDoc;
      tags?: string[];
      references?: ProjectReferences;
      locks?: LockDenied[];
    }
  | { type: "presence"; event: "join" | "leave"; presence: CollabPresence }
  | { type: "cursor"; sessionId: string; x: number | null; y: number | null }
  | { type: "cursor_chat"; sessionId: string; x: number | null; y: number | null; text: string }
  | { type: "viewport"; sessionId: string; x: number; y: number; scale: number; width?: number; height?: number }
  | { type: "preview"; sessionId: string; kind: "move"; items: MovePreviewRect[] }
  | { type: "chat"; message: ChatMessage }
  | { type: "view_invite"; sessionId: string; targetSessionId?: string | null }
  | { type: "lock_result"; requestId: string; granted: string[]; denied: LockDenied[] }
  | { type: "lock_changed"; locks: ElementLock[] }
  | { type: "undo_state"; userId: string; state: UndoState }
  | {
      type: "undo_result";
      requestId: string;
      action: "undo" | "redo";
      ok: boolean;
      version: number;
      reason?: string;
      skipped?: SkippedOperationChange[];
      cascaded?: string[];
      targetOpId?: string;
    }
  | { type: "member_update"; member: CollabMember }
  | { type: "edit_request"; request: EditRequest }
  | { type: "room_update"; room: RoomSummary }
  | { type: "member"; event: "join" | "leave" | "role"; member: CollabMember }
  | { type: "attachment"; attachmentId: string; contentType: string }
  | { type: "error"; message: string; code?: string }
  | { type: "pong" }
  | { type: "auth_ok"; user: { id: string; email: string; name: string } };

const coordinateSchema = z.number().finite().nullable();

const movePreviewRectSchema = z.object({
  uuid: z.string().min(1).max(128),
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().nonnegative().max(1_000_000_000),
  height: z.number().finite().nonnegative().max(1_000_000_000),
});

export const clientMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("auth"), token: z.string().min(1).max(512) }),
  z.object({ type: z.literal("join"), roomId: z.string().min(1).max(128) }),
  z.object({
    type: z.literal("op"),
    baseVersion: z.number().int().min(0),
    delta: z.unknown(),
    opId: z.string().min(1).max(200),
  }),
  z.object({ type: z.literal("cursor"), x: coordinateSchema, y: coordinateSchema }),
  z.object({
    type: z.literal("cursor_chat"),
    x: coordinateSchema,
    y: coordinateSchema,
    text: z.string().max(10_000),
  }),
  z.object({
    type: z.literal("viewport"),
    x: z.number().finite(),
    y: z.number().finite(),
    scale: z.number().finite().positive().max(100_000),
    width: z.number().finite().positive().max(1_000_000).optional(),
    height: z.number().finite().positive().max(1_000_000).optional(),
  }),
  z.object({
    type: z.literal("preview"),
    kind: z.literal("move"),
    items: z.array(movePreviewRectSchema).max(2000),
  }),
  z.object({ type: z.literal("chat"), text: z.string().min(1).max(4000) }),
  z.object({
    type: z.literal("view_invite"),
    targetSessionId: z.string().min(1).max(128).nullish(),
  }),
  z.object({
    type: z.literal("lock_acquire"),
    objectIds: z.array(z.string().min(1).max(128)).max(500),
    requestId: z.string().min(1).max(200),
  }),
  z.object({
    type: z.literal("lock_renew"),
    objectIds: z.array(z.string().min(1).max(128)).max(500),
  }),
  z.object({
    type: z.literal("lock_release"),
    objectIds: z.array(z.string().min(1).max(128)).max(500),
  }),
  z.object({
    type: z.literal("undo"),
    requestId: z.string().min(1).max(200),
    targetOpId: z.string().min(1).max(200).nullish(),
  }),
  z.object({
    type: z.literal("redo"),
    requestId: z.string().min(1).max(200),
    targetOpId: z.string().min(1).max(200).nullish(),
  }),
  z.object({ type: z.literal("ping") }),
]);

export type ParsedClientMessage = z.infer<typeof clientMessageSchema>;
