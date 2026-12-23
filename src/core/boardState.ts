import { BallInstance, TubeState } from './types';

/**
 * Pure immutable/cloneable BoardState powering BallSortSolver, ShuffleRules,
 * LevelGenerator, and GameController.
 * Slot convention: balls[0] = Bottom, balls[balls.length - 1] = Top.
 */
export class BoardState {
  public tubes: TubeState[];

  constructor(tubes: TubeState[]) {
    this.tubes = tubes;
  }

  public clone(): BoardState {
    return new BoardState(
      this.tubes.map((t) => ({
        ...t,
        balls: t.balls.map((b) => ({ ...b })),
      }))
    );
  }

  public getTubeCount(): number {
    return this.tubes.length;
  }

  public getTube(index: number): TubeState {
    return this.tubes[index];
  }

  public getCount(index: number): number {
    return this.tubes[index].balls.length;
  }

  public getCapacity(index: number): number {
    return this.tubes[index].capacity;
  }

  public getRemain(index: number): number {
    const t = this.tubes[index];
    return Math.max(0, t.capacity - t.balls.length);
  }

  public isEmpty(index: number): boolean {
    return this.tubes[index].balls.length === 0;
  }

  public isFull(index: number): boolean {
    const t = this.tubes[index];
    return t.balls.length >= t.capacity;
  }

  public getTopBall(index: number): BallInstance | null {
    const balls = this.tubes[index].balls;
    return balls.length > 0 ? balls[balls.length - 1] : null;
  }

  public getTopColor(index: number): number {
    const top = this.getTopBall(index);
    return top ? top.colorId : 0;
  }

  public isTopFrozen(index: number): boolean {
    const top = this.getTopBall(index);
    return top !== null && top.iceLayers > 0;
  }

  public isTubeLocked(index: number): boolean {
    const t = this.tubes[index];
    return t.isCurtainClosed || t.vineLocks > 0;
  }

  public isTubeSingleColor(index: number): boolean {
    const balls = this.tubes[index].balls;
    if (balls.length === 0) return false;
    const c = balls[0].colorId;
    for (let i = 1; i < balls.length; i++) {
      if (balls[i].colorId !== c) return false;
    }
    return true;
  }

  public isTubeCompletedPure(index: number): boolean {
    const t = this.tubes[index];
    if (t.isCurtainClosed || t.vineLocks > 0) return false;
    if (t.balls.length !== t.capacity) return false;
    const c = t.balls[0].colorId;
    for (let i = 0; i < t.balls.length; i++) {
      if (t.balls[i].colorId !== c || t.balls[i].isHidden || t.balls[i].iceLayers > 0) {
        return false;
      }
    }
    return true;
  }

  public isSolved(): boolean {
    for (let i = 0; i < this.tubes.length; i++) {
      const t = this.tubes[i];
      if (t.balls.length === 0) continue;
      if (!this.isTubeCompletedPure(i)) return false;
    }
    return true;
  }

  public canSelectSource(index: number, allowBreakCompletedTube = false): boolean {
    const t = this.tubes[index];
    if (!t || t.balls.length === 0) return false;
    if (t.isCurtainClosed || t.vineLocks > 0) return false;
    if (t.limitOutRemaining !== null && t.limitOutRemaining <= 0) return false;
    if (this.isTopFrozen(index)) return false;
    if (!allowBreakCompletedTube && (t.isCompleted || this.isTubeCompletedPure(index))) {
      return false;
    }
    return true;
  }

  public countTopSameMovable(index: number): number {
    const t = this.tubes[index];
    if (!t || t.balls.length === 0) return 0;
    const top = t.balls[t.balls.length - 1];
    if (top.iceLayers > 0 || top.isHidden) return 0;
    const color = top.colorId;
    let count = 0;
    for (let i = t.balls.length - 1; i >= 0; i--) {
      const b = t.balls[i];
      if (b.colorId !== color || b.iceLayers > 0 || b.isHidden) break;
      count++;
    }
    return count;
  }

  public canImport(from: number, to: number): boolean {
    if (from === to) return false;
    const src = this.tubes[from];
    const dst = this.tubes[to];
    if (!src || !dst) return false;
    if (dst.isCurtainClosed || dst.vineLocks > 0 || dst.isCompleted) return false;
    if (dst.balls.length >= dst.capacity) return false;
    const srcTop = this.getTopBall(from);
    if (!srcTop) return false;
    if (dst.balls.length === 0) return true;
    const dstTop = this.getTopBall(to)!;
    if (dstTop.isHidden) return false;
    return dstTop.colorId === srcTop.colorId;
  }

  /**
   * Pure relocation check: source tube contains ONLY 1 color, has no hidden/frozen/special
   * restrictions that moving would alter, and destination is an empty tube of >= capacity.
   */
  public isPureRelocation(from: number, to: number, moveCount: number): boolean {
    const src = this.tubes[from];
    const dst = this.tubes[to];
    if (dst.balls.length !== 0) return false;
    if (moveCount !== src.balls.length) return false;
    if (src.limitOutRemaining !== null) return false;
    for (const b of src.balls) {
      if (b.isHidden || b.iceLayers > 0 || b.isMagnet) return false;
    }
    return this.isTubeSingleColor(from) && dst.capacity >= src.capacity;
  }

  /**
   * Exact ordered hash (preserves tube indices and all modifier states).
   */
  public computeExactHash(): bigint {
    let h = 14695981039346656037n;
    const prime = 1099511628211n;
    const mask = (1n << 64n) - 1n;

    for (let i = 0; i < this.tubes.length; i++) {
      const t = this.tubes[i];
      h = ((h ^ BigInt(t.capacity)) * prime) & mask;
      h = ((h ^ BigInt(t.isCurtainClosed ? 1 : 0)) * prime) & mask;
      h = ((h ^ BigInt(t.vineLocks + 17)) * prime) & mask;
      h = ((h ^ BigInt((t.limitOutRemaining ?? 99) + 31)) * prime) & mask;
      h = ((h ^ BigInt(t.balls.length + 53)) * prime) & mask;
      for (let j = 0; j < t.balls.length; j++) {
        const b = t.balls[j];
        const code =
          BigInt(b.colorId) |
          (BigInt(b.isHidden ? 1 : 0) << 5n) |
          (BigInt(b.iceLayers) << 6n) |
          (BigInt(b.isMagnet ? 1 : 0) << 9n);
        h = ((h ^ code) * prime) & mask;
      }
      h = ((h ^ 0xffn) * prime) & mask;
    }
    return h;
  }

  /**
   * Canonical state hash: sorts plain tubes lexicographically to collapse
   * permutation-isomorphic states for solver deduplication.
   */
  public computeHash(): bigint {
    const plainSignatures: string[] = [];
    const pinnedSignatures: string[] = [];

    for (let i = 0; i < this.tubes.length; i++) {
      const t = this.tubes[i];
      const ballPart = t.balls
        .map((b) => `${b.colorId}:${b.isHidden ? 1 : 0}:${b.iceLayers}:${b.isMagnet ? 1 : 0}`)
        .join(',');
      const sig = `${t.capacity}|${t.isCurtainClosed ? 1 : 0}|${t.vineLocks}|${t.limitOutRemaining ?? -1}|${ballPart}`;
      const hasModifier = t.isCurtainClosed || t.vineLocks > 0 || t.limitOutRemaining !== null;
      if (hasModifier) {
        pinnedSignatures.push(`${i}#${sig}`);
      } else {
        plainSignatures.push(sig);
      }
    }
    plainSignatures.sort();
    const combined = plainSignatures.join(';') + '||' + pinnedSignatures.join(';');

    let h = 14695981039346656037n;
    const prime = 1099511628211n;
    const mask = (1n << 64n) - 1n;
    for (let i = 0; i < combined.length; i++) {
      h = ((h ^ BigInt(combined.charCodeAt(i))) * prime) & mask;
    }
    return h;
  }

  /**
   * Apply a logical move directly on this BoardState (used by solver & generator).
   */
  public applySimpleMove(from: number, to: number, moveCount: number): boolean {
    const src = this.tubes[from];
    const dst = this.tubes[to];
    const moved = src.balls.splice(src.balls.length - moveCount, moveCount);
    // Preserve stack order when transferring consecutive same-color balls
    for (let i = moved.length - 1; i >= 0; i--) {
      dst.balls.push(moved[i]);
    }
    // Reveal new top ball if hidden
    const newSrcTop = this.getTopBall(from);
    if (newSrcTop && newSrcTop.isHidden) {
      newSrcTop.isHidden = false;
    }
    // LimitOut decrement
    if (src.limitOutRemaining !== null && src.limitOutRemaining > 0) {
      src.limitOutRemaining--;
    }
    // Thaw 1 layer on frozen top balls across board on every valid move
    for (let i = 0; i < this.tubes.length; i++) {
      const top = this.getTopBall(i);
      if (top && top.iceLayers > 0 && i !== to) {
        top.iceLayers--;
      }
    }
    // Check completion & unlock curtain/vine
    const completedNow = this.isTubeCompletedPure(to);
    if (completedNow) {
      dst.isCompleted = true;
      // Unlock 1 curtain or vine tube
      const curtainTube = this.tubes.find((t) => t.isCurtainClosed);
      if (curtainTube) curtainTube.isCurtainClosed = false;
      const vineTube = this.tubes.find((t) => t.vineLocks > 0);
      if (vineTube) vineTube.vineLocks--;
    }
    return completedNow;
  }
}

export function createSimpleBoard(
  tubeColors: number[][],
  capacity = 4
): BoardState {
  let seq = 1;
  const tubes: TubeState[] = tubeColors.map((colors, idx) => {
    const balls: BallInstance[] = colors.map((colorId) => ({
      id: `b_${idx}_${seq++}`,
      colorId,
      isHidden: false,
      iceLayers: 0,
      isMagnet: false,
    }));
    const isFullPure =
      balls.length === capacity &&
      balls.every((b) => b.colorId === balls[0].colorId);
    return {
      index: idx,
      capacity,
      balls,
      isCurtainClosed: false,
      vineLocks: 0,
      limitOutRemaining: null,
      isInitialCompleted: isFullPure,
      isCompleted: isFullPure,
      isTempExtra: false,
    };
  });
  return new BoardState(tubes);
}
