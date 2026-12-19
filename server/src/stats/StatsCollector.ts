interface Bucket {
  bytesIn: number;
  bytesOut: number;
  ops: number;
}

export interface TrafficSnapshot {
  connections: number;
  opsPerSec: number;
  bytesInPerSec: number;
  bytesOutPerSec: number;
  opsTotal: number;
  bytesInTotal: number;
  bytesOutTotal: number;
  uptimeSec: number;
}

const WINDOW_SECONDS = 10;

export class StatsCollector {
  private readonly buckets = new Map<number, Bucket>();
  private readonly startedAt = Date.now();
  private connections = 0;
  private opsTotal = 0;
  private bytesInTotal = 0;
  private bytesOutTotal = 0;

  private bucket(): Bucket {
    const second = Math.floor(Date.now() / 1000);
    let bucket = this.buckets.get(second);
    if (!bucket) {
      bucket = { bytesIn: 0, bytesOut: 0, ops: 0 };
      this.buckets.set(second, bucket);
      this.prune(second);
    }
    return bucket;
  }

  private prune(nowSecond: number): void {
    for (const second of this.buckets.keys()) {
      if (nowSecond - second > 120) this.buckets.delete(second);
    }
  }

  recordBytesIn(bytes: number): void {
    if (bytes <= 0) return;
    this.bytesInTotal += bytes;
    this.bucket().bytesIn += bytes;
  }

  recordBytesOut(bytes: number): void {
    if (bytes <= 0) return;
    this.bytesOutTotal += bytes;
    this.bucket().bytesOut += bytes;
  }

  recordOp(): void {
    this.opsTotal += 1;
    this.bucket().ops += 1;
  }

  recordConnection(delta: number): void {
    this.connections = Math.max(0, this.connections + delta);
  }

  snapshot(): TrafficSnapshot {
    const nowSecond = Math.floor(Date.now() / 1000);
    this.prune(nowSecond);
    let bytesIn = 0;
    let bytesOut = 0;
    let ops = 0;
    for (let i = 0; i < WINDOW_SECONDS; i++) {
      const bucket = this.buckets.get(nowSecond - i);
      if (!bucket) continue;
      bytesIn += bucket.bytesIn;
      bytesOut += bucket.bytesOut;
      ops += bucket.ops;
    }
    return {
      connections: this.connections,
      opsPerSec: Number((ops / WINDOW_SECONDS).toFixed(2)),
      bytesInPerSec: Math.round(bytesIn / WINDOW_SECONDS),
      bytesOutPerSec: Math.round(bytesOut / WINDOW_SECONDS),
      opsTotal: this.opsTotal,
      bytesInTotal: this.bytesInTotal,
      bytesOutTotal: this.bytesOutTotal,
      uptimeSec: Math.floor((Date.now() - this.startedAt) / 1000),
    };
  }
}
