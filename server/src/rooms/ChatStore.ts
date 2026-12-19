import fs from "node:fs";
import path from "node:path";
import { ensureDir, readJsonFile, writeJsonFileAtomic } from "../storage/jsonStore";

export interface ChatMessage {
  id: string;
  sessionId: string;
  userId: string;
  name: string;
  text: string;
  createdAt: number;
}

const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_HISTORY = 200;

export class ChatStore {
  private readonly dir: string;

  constructor(dataDir: string) {
    this.dir = path.join(dataDir, "chats");
    ensureDir(this.dir);
  }

  private filePath(roomId: string): string {
    if (!SAFE_ID_RE.test(roomId)) throw new Error("Invalid roomId");
    return path.join(this.dir, roomId + ".json");
  }

  list(roomId: string): ChatMessage[] {
    const data = readJsonFile<ChatMessage[]>(this.filePath(roomId));
    return Array.isArray(data) ? data : [];
  }

  append(roomId: string, message: ChatMessage): ChatMessage[] {
    const messages = this.list(roomId);
    messages.push(message);
    while (messages.length > MAX_HISTORY) messages.shift();
    writeJsonFileAtomic(this.filePath(roomId), messages);
    return messages;
  }

  delete(roomId: string): void {
    const file = this.filePath(roomId);
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
}
