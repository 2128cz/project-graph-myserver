import type { StageMapDoc } from "./stageMap";

export type CollabRole = "owner" | "editor" | "viewer";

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

export interface RoomData {
  roomId: string;
  inviteCode: string;
  ownerId: string;
  version: number;
  stage: StageMapDoc;
  tags: string[];
  references: ProjectReferences;
  members: CollabMember[];
  createdAt: number;
  updatedAt: number;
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
    const { roomId, inviteCode, version, stage, tags, references, members } = this.data;
    return {
      roomId,
      inviteCode,
      version,
      stage,
      tags,
      references,
      members: members.map((member) => ({ ...member })),
    };
  }
}

export function canEditRole(role: CollabRole): boolean {
  return role === "owner" || role === "editor";
}
