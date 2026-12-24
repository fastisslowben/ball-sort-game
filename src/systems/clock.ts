// Pausable game clock + frame scheduler: all animation / feedback timings use this clock
// so ads and backgrounding freeze every track coherently (no floating balls on resume).
export class GameClock {
  private pausedAt = 0;
  private pausedTotal = 0;
  paused = false;
  constructor(private source: () => number = () => performance.now()) {}
  now(): number {
    return (this.paused ? this.pausedAt : this.source()) - this.pausedTotal;
  }
  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.pausedAt = this.source();
  }
  resume(): void {
    if (!this.paused) return;
    this.pausedTotal += this.source() - this.pausedAt;
    this.paused = false;
  }
}

export class Scheduler {
  private q: Array<{ t: number; fn: () => void; tag?: string }> = [];
  at(t: number, fn: () => void, tag?: string): void {
    this.q.push({ t, fn, tag });
  }
  tick(now: number): void {
    if (!this.q.length) return;
    const due = this.q.filter((e) => e.t <= now).sort((a, b) => a.t - b.t);
    if (!due.length) return;
    this.q = this.q.filter((e) => e.t > now);
    for (const e of due) e.fn();
  }
  pending(tag?: string): number {
    return tag ? this.q.filter((e) => e.tag === tag).length : this.q.length;
  }
  cancel(tag: string): void {
    this.q = this.q.filter((e) => e.tag !== tag);
  }
  clear(): void {
    this.q = [];
  }
  /** run everything immediately (tests / skip) */
  flush(): void {
    while (this.q.length) {
      const all = this.q.sort((a, b) => a.t - b.t);
      this.q = [];
      for (const e of all) e.fn();
    }
  }
}
