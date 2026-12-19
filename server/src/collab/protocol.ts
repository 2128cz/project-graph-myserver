import { z } from "zod";
import type { CollabMember, CollabRole, ProjectReferences } from "../rooms/Room";
import type { StageMapDoc } from "../rooms/stageMap";

export type { CollabMember, CollabRole, ProjectReferences };

export interface CollabPresence {
  sessionId: string;
  userId: string;
  role: CollabRole;
  name: string;
  email: string;
  color: string;
}

export type ClientToServerMessage =
  | { type: "auth"; token: string }
  | { type: "join"; roomId: string }
  | { type: "op"; baseVersion: number; delta: unknown; opId: string }
  | { type: "cursor"; x: number | null; y: number | null }
  | { type: "cursor_chat"; x: number | null; y: number | null; text: string }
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
    }
  | { type: "op"; version: number; delta: unknown; from: string; opId: string }
  | {
      type: "reject";
      baseVersion: number;
      serverVersion: number;
      reason: string;
      stage?: StageMapDoc;
      tags?: string[];
      references?: ProjectReferences;
    }
  | { type: "presence"; event: "join" | "leave"; presence: CollabPresence }
  | { type: "cursor"; sessionId: string; x: number | null; y: number | null }
  | { type: "cursor_chat"; sessionId: string; x: number | null; y: number | null; text: string }
  | { type: "attachment"; attachmentId: string; contentType: string }
  | { type: "error"; message: string }
  | { type: "pong" }
  | { type: "auth_ok"; user: { id: string; email: string; name: string } };

const coordinateSchema = z.number().finite().nullable();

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
  z.object({ type: z.literal("ping") }),
]);

export type ParsedClientMessage = z.infer<typeof clientMessageSchema>;
