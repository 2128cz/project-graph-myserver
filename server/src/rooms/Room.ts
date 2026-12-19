import type { OperationRecord } from "./operationStack";
import type { StageMapDoc } from "./stageMap";

export type CollabRole = "owner" | "editor" | "viewer";
export type JoinRole = "editor" | "viewer";
export type EditPolicy = "open" | "request" | "invite";

export interface CollabMember {
  userId: string;
  role: CollabRole;
  name: string;
  email: string;
}

export interface ProjectReferences {
  sections: Record<string, string[]>;
  files: string[];
}

export interface EditRequest {
  id: string;
  userId: string;
  name: string;
  email: string;
  message: string;
  status: "pending" | "approved" | "rejected";
  createdAt: number;
  resolvedAt?: number;
}

export interface FieldMeta {
  version: number;
  userId: string;
  updatedAt: number;
  opId?: string;
}

export interface RoomData {
  roomId: string;
  inviteCode: string;
  ownerId: string;
  version: number;
  stage: StageMapDoc;
  operationLog?: OperationRecord[];
  fieldMeta?: Record<string, FieldMeta>;
  tags: string[];
  references: ProjectReferences;
  members: CollabMember[];
  createdAt: number;
  updatedAt: number;
  title: string;
  description: string;
  roomCode: string;
  listed: boolean;
  inviteRequired: boolean;
  passwordHash: string | null;
  defaultRole: JoinRole;
  editPolicy: EditPolicy;
  editRequests: EditRequest[];
}

export interface RoomSettingsPatch {
  title?: string;
  description?: string;
  roomCode?: string;
  listed?: boolean;
  inviteRequired?: boolean;
  defaultRole?: JoinRole;
  editPolicy?: EditPolicy;
  password?: string | null;
}

export interface RoomSummary {
  roomId: string;
  roomCode: string;
  title: string;
  description: string;
  ownerId: string;
  listed: boolean;
  inviteRequired: boolean;
  requiresPassword: boolean;
  defaultRole: JoinRole;
  editPolicy: EditPolicy;
  version: number;
  memberCount: number;
  createdAt: number;
  updatedAt: number;
}

export function normalizeRoomData(raw: RoomData): RoomData {
  return {
    ...raw,
    title: typeof raw.title === "string" && raw.title.trim() ? raw.title : "未命名画布",
    description: typeof raw.description === "string" ? raw.description : "",
    roomCode: typeof raw.roomCode === "string" && raw.roomCode ? raw.roomCode.toLowerCase() : "room-" + raw.roomId.slice(0, 8),
    listed: raw.listed === true,
    inviteRequired: raw.inviteRequired !== false,
    passwordHash: typeof raw.passwordHash === "string" && raw.passwordHash ? raw.passwordHash : null,
    defaultRole: raw.defaultRole === "viewer" ? "viewer" : "editor",
    editPolicy: raw.editPolicy === "open" || raw.editPolicy === "request" ? raw.editPolicy : "invite",
    editRequests: Array.isArray(raw.editRequests) ? raw.editRequests : [],
    fieldMeta: raw.fieldMeta && typeof raw.fieldMeta === "object" && !Array.isArray(raw.fieldMeta) ? raw.fieldMeta : {},
    operationLog: Array.isArray(raw.operationLog) ? raw.operationLog : [],
  };
}

export class Room {
  constructor(public readonly data: RoomData) {}

  get roomId(): string {
    return this.data.roomId;
  }

  get version(): number {
    return this.data.version;
  }

  findMember(userId: string): CollabMember | undefined {
    return this.data.members.find((member) => member.userId === userId);
  }

  toHttpResponse() {
    const d = this.data;
    return {
      roomId: d.roomId,
      inviteCode: d.inviteCode,
      version: d.version,
      stage: d.stage,
      tags: d.tags,
      references: d.references,
      members: d.members.map((member) => ({ ...member })),
      title: d.title,
      description: d.description,
      roomCode: d.roomCode,
      listed: d.listed,
      inviteRequired: d.inviteRequired,
      requiresPassword: Boolean(d.passwordHash),
      defaultRole: d.defaultRole,
      editPolicy: d.editPolicy,
      editRequests: d.editRequests.map((request) => ({ ...request })),
      ownerId: d.ownerId,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
    };
  }

  toSummary(): RoomSummary {
    const d = this.data;
    return {
      roomId: d.roomId,
      roomCode: d.roomCode,
      title: d.title,
      description: d.description,
      ownerId: d.ownerId,
      listed: d.listed,
      inviteRequired: d.inviteRequired,
      requiresPassword: Boolean(d.passwordHash),
      defaultRole: d.defaultRole,
      editPolicy: d.editPolicy,
      version: d.version,
      memberCount: d.members.length,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
    };
  }
}

export function canEditRole(role: CollabRole): boolean {
  return role === "owner" || role === "editor";
}
