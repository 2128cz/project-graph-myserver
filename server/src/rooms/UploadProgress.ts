export type UploadProgressStatus = "running" | "success" | "error";

export interface UploadProgressSnapshot {
  progress: number;
  message: string;
  status: UploadProgressStatus;
  updatedAt: number;
}

const FINISHED_TTL_MS = 60_000;

export class UploadProgressRegistry {
  private readonly items = new Map<string, UploadProgressSnapshot>();
  private readonly expiresAt = new Map<string, number>();

  set(id: string, progress: number, message: string, status: UploadProgressStatus = "running"): void {
    const now = Date.now();
    const clamped = Math.max(0, Math.min(100, Math.round(progress)));
    this.items.set(id, { progress: clamped, message, status, updatedAt: now });
    this.expiresAt.set(id, status === "running" ? Number.POSITIVE_INFINITY : now + FINISHED_TTL_MS);
    this.prune(now);
  }

  fail(id: string, message: string): void {
    const current = this.items.get(id);
    this.set(id, current?.progress ?? 0, message, "error");
  }

  get(id: string): UploadProgressSnapshot | null {
    const now = Date.now();
    this.prune(now);
    const item = this.items.get(id);
    return item ? { ...item } : null;
  }

  private prune(now: number): void {
    for (const [id, expiresAt] of this.expiresAt) {
      if (expiresAt <= now) {
        this.expiresAt.delete(id);
        this.items.delete(id);
      }
    }
  }
}
