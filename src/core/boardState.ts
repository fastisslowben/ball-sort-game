// Pure logical board state + exact / canonical hashing (dev spec §1.2, §3.1).
// Slot convention: balls[0] = bottom, balls[length-1] = top.
import type { BallInstance, Move, RecordStep, TubeState } from './types';

export function cloneBall(b: BallInstance): BallInstance {
  const c: BallInstance = { id: b.id, color: b.color };
  if (b.hidden) c.hidden = true;
  if (b.ice) c.ice = b.ice;
  if (b.magnet) c.magnet = true;
  return c;
}

export function cloneTube(t: TubeState): TubeState {
  const c: TubeState = { id: t.id, capacity: t.capacity, balls: t.balls.map(cloneBall) };
  if (t.curtain) c.curtain = true;
  if (t.vine) c.vine = true;
  if (t.limitOut !== undefined) c.limitOut = t.limitOut;
  if (t.temp) c.temp = true;
  return c;
}

/** two independent 32-bit FNV-style hashes folded into one 64-bit bigint */
export function hash64(s: string): bigint {
  let h1 = 0x811c9dc5 | 0;
  let h2 = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995);
    h2 ^= h2 >>> 15;
  }
  return (BigInt(h1 >>> 0) << 32n) | BigInt(h2 >>> 0);
}

export interface MoveOptions {
  allowBreakCompletedTube?: boolean;
}

export class BoardState {
  tubes: TubeState[];

  constructor(tubes: TubeState[]) {
    this.tubes = tubes;
  }

  static from(tubes: TubeState[]): BoardState {
    return new BoardState(tubes.map(cloneTube));
  }

  /** Convenience for tests: arrays of colors bottom->top */
  static fromColors(cols: number[][], capacity = 4): BoardState {
    let n = 0;
    return new BoardState(
      cols.map((c, i) => ({ id: i, capacity, balls: c.map((color) => ({ id: `b${n++}`, color })) })),
    );
  }

  clone(): BoardState {
    return BoardState.from(this.tubes);
  }

  get size(): number {
    return this.tubes.length;
  }

  getCount(i: number): number {
    return this.tubes[i].balls.length;
  }

  getCapacity(i: number): number {
    return this.tubes[i].capacity;
  }

  getRemain(i: number): number {
    const t = this.tubes[i];
    return t.capacity - t.balls.length;
  }

  isEmpty(i: number): boolean {
    return this.tubes[i].balls.length === 0;
  }

  top(i: number): BallInstance | undefined {
    const b = this.tubes[i].balls;
    return b[b.length - 1];
  }

  getTopColor(i: number): number {
    const t = this.top(i);
    return t ? t.color : 0;
  }

  isTopFrozen(i: number): boolean {
    const t = this.top(i);
    return !!t && (t.ice ?? 0) > 0;
  }

  isLocked(i: number): boolean {
    const t = this.tubes[i];
    return !!t.curtain || !!t.vine;
  }

  /** full + monochrome (the "满管" sealed state) */
  isComplete(i: number): boolean {
    const t = this.tubes[i];
    if (t.balls.length !== t.capacity || t.balls.length === 0) return false;
    const c = t.balls[0].color;
    for (const b of t.balls) if (b.color !== c) return false;
    return true;
  }

  isWin(): boolean {
    for (let i = 0; i < this.tubes.length; i++) {
      if (this.tubes[i].balls.length === 0) continue;
      if (!this.isComplete(i)) return false;
    }
    return true;
  }

  canSelectSource(i: number, opts: MoveOptions = {}): boolean {
    const t = this.tubes[i];
    if (!t || t.balls.length === 0) return false;
    if (t.curtain || t.vine) return false;
    if (t.limitOut !== undefined && t.limitOut <= 0) return false;
    if (this.isTopFrozen(i)) return false;
    if (this.isComplete(i) && !opts.allowBreakCompletedTube) return false;
    return true;
  }

  /** number of consecutive same-color, unfrozen, revealed balls at the top */
  countTopSameMovable(i: number): number {
    const b = this.tubes[i].balls;
    if (b.length === 0) return 0;
    const c = b[b.length - 1].color;
    let n = 0;
    for (let k = b.length - 1; k >= 0; k--) {
      const ball = b[k];
      if (ball.color !== c || (ball.ice ?? 0) > 0 || ball.hidden) break;
      n++;
    }
    return n;
  }

  canImport(from: number, to: number): boolean {
    if (from === to) return false;
    const t = this.tubes[to];
    if (!t || t.curtain || t.vine) return false;
    if (t.balls.length >= t.capacity) return false;
    if (t.balls.length === 0) return true;
    return this.getTopColor(to) === this.getTopColor(from);
  }

  moveCountFor(from: number, to: number): number {
    return Math.min(this.countTopSameMovable(from), this.getRemain(to));
  }

  isLegalMove(from: number, to: number, opts: MoveOptions = {}): boolean {
    return this.canSelectSource(from, opts) && this.canImport(from, to) && this.moveCountFor(from, to) > 0;
  }

  /** every legal (from,to) pair without solver pruning */
  legalMoves(opts: MoveOptions = {}): Move[] {
    const out: Move[] = [];
    for (let f = 0; f < this.tubes.length; f++) {
      if (!this.canSelectSource(f, opts)) continue;
      for (let t = 0; t < this.tubes.length; t++) {
        if (!this.canImport(f, t)) continue;
        const c = this.moveCountFor(f, t);
        if (c > 0) out.push({ from: f, to: t, count: c });
      }
    }
    return out;
  }

  /**
   * Apply a move in place with all variant side effects and return an atomic
   * RecordStep (limit-out consumption, thaw, question reveal, completion,
   * curtain / vine unlocks).
   */
  applyMove(from: number, to: number, count?: number): RecordStep {
    const src = this.tubes[from];
    const dst = this.tubes[to];
    const n = count ?? this.moveCountFor(from, to);
    const moved = src.balls.splice(src.balls.length - n, n);
    dst.balls.push(...moved);
    const step: RecordStep = {
      kind: 'move',
      fromTube: from,
      toTube: to,
      count: n,
      colorId: moved[0]?.color ?? 0,
      revealedQuestionBallIds: [],
      thawedFrozenDeltas: [],
      unlockedVineTubeIds: [],
      unlockedCurtainTubeIds: [],
      wasTargetCompletedAfter: false,
      completedTubes: [],
    };
    if (src.limitOut !== undefined) {
      src.limitOut -= 1;
      step.limitOutTubeId = from;
    }
    this.thawAll(step);
    this.revealTops(step);
    if (this.isComplete(to)) {
      step.wasTargetCompletedAfter = true;
      this.onTubeFull(to, step);
    }
    return step;
  }

  /** every successful move cracks one ice layer on every frozen ball */
  thawAll(step: RecordStep): void {
    for (const t of this.tubes) {
      if (t.curtain || t.vine) continue;
      for (const b of t.balls) {
        if (b.ice && b.ice > 0) {
          step.thawedFrozenDeltas.push({ ballId: b.id, prevIce: b.ice });
          b.ice -= 1;
          if (b.ice <= 0) delete b.ice;
        }
      }
    }
  }

  revealTops(step: RecordStep): void {
    for (const t of this.tubes) {
      if (t.curtain) continue;
      const top = t.balls[t.balls.length - 1];
      if (top && top.hidden) {
        delete top.hidden;
        step.revealedQuestionBallIds.push(top.id);
      }
    }
  }

  /** OnTubeFull: reveal the sealed tube, open 1 curtain tube and 1 vine tube */
  onTubeFull(i: number, step: RecordStep): void {
    step.completedTubes.push(i);
    for (const b of this.tubes[i].balls) {
      if (b.hidden) {
        delete b.hidden;
        step.revealedQuestionBallIds.push(b.id);
      }
    }
    const curtainIdx = this.tubes.findIndex((t, k) => k !== i && t.curtain);
    if (curtainIdx >= 0) {
      delete this.tubes[curtainIdx].curtain;
      step.unlockedCurtainTubeIds.push(curtainIdx);
      // the newly uncovered tube shows its top ball
      const top = this.tubes[curtainIdx].balls[this.tubes[curtainIdx].balls.length - 1];
      if (top && top.hidden) {
        delete top.hidden;
        step.revealedQuestionBallIds.push(top.id);
      }
    }
    const vineIdx = this.tubes.findIndex((t, k) => k !== i && t.vine);
    if (vineIdx >= 0) {
      delete this.tubes[vineIdx].vine;
      step.unlockedVineTubeIds.push(vineIdx);
    }
  }

  private findBall(id: string): BallInstance | undefined {
    for (const t of this.tubes) for (const b of t.balls) if (b.id === id) return b;
    return undefined;
  }

  /** exact inverse of applyMove (never refunds items — that is the caller's concern) */
  undoMove(step: RecordStep): void {
    for (const i of step.unlockedVineTubeIds) this.tubes[i].vine = true;
    for (const i of step.unlockedCurtainTubeIds) this.tubes[i].curtain = true;
    for (const id of step.revealedQuestionBallIds) {
      const b = this.findBall(id);
      if (b) b.hidden = true;
    }
    for (const d of step.thawedFrozenDeltas) {
      const b = this.findBall(d.ballId);
      if (b) b.ice = d.prevIce;
    }
    if (step.limitOutTubeId !== undefined) {
      const t = this.tubes[step.limitOutTubeId];
      t.limitOut = (t.limitOut ?? 0) + 1;
    }
    const dst = this.tubes[step.toTube];
    const moved = dst.balls.splice(dst.balls.length - step.count, step.count);
    this.tubes[step.fromTube].balls.push(...moved);
  }

  /** ComputeExactHash: per-tube in order, includes ice, locks and limit counts */
  exactKey(): string {
    let s = '';
    for (const t of this.tubes) s += tubeKey(t) + '|';
    return s;
  }

  computeExactHash(): bigint {
    return hash64(this.exactKey());
  }

  /** ComputeHash: plain (unmodified) tubes are sorted so permutations collapse */
  canonicalKey(): string {
    const plain: string[] = [];
    let fixed = '';
    for (let i = 0; i < this.tubes.length; i++) {
      const t = this.tubes[i];
      const k = tubeKey(t);
      if (t.curtain || t.vine || t.limitOut !== undefined) fixed += i + ':' + k + '|';
      else plain.push(k);
    }
    plain.sort();
    return fixed + '#' + plain.join('|');
  }

  computeHash(): bigint {
    return hash64(this.canonicalKey());
  }

  toColors(): number[][] {
    return this.tubes.map((t) => t.balls.map((b) => b.color));
  }
}

function tubeKey(t: TubeState): string {
  let s = t.capacity.toString(36);
  if (t.curtain) s += 'C';
  if (t.vine) s += 'V';
  if (t.limitOut !== undefined) s += 'L' + t.limitOut;
  s += ':';
  for (const b of t.balls) {
    s += b.color.toString(36);
    if (b.ice) s += '*' + b.ice;
    if (b.hidden) s += '?';
    s += ',';
  }
  return s;
}
