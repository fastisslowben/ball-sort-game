// ShuffleRules — eligibility check + deterministic exportable re-order plan (design spec §6.3).
import { BoardState, cloneBall } from './boardState';
import type { BallInstance, RecordStep } from './types';
import { Rng } from './rng';

export const ShuffleRules = {
  /** non-empty, not sealed, no curtain / vine, and ≥ 2 distinct colors among unfrozen balls */
  isTubeEligible(state: BoardState, i: number): boolean {
    const t = state.tubes[i];
    if (!t || t.balls.length === 0) return false;
    if (state.isComplete(i)) return false;
    if (t.curtain || t.vine) return false;
    const colors = new Set<number>();
    for (const b of t.balls) if (!((b.ice ?? 0) > 0)) colors.add(b.color);
    return colors.size >= 2;
  },

  eligibleTubes(state: BoardState): number[] {
    const out: number[] = [];
    for (let i = 0; i < state.size; i++) if (ShuffleRules.isTubeEligible(state, i)) out.push(i);
    return out;
  },

  hasAnyEligible(state: BoardState): boolean {
    return ShuffleRules.eligibleTubes(state).length > 0;
  },

  /** can `color` placed on top of tube `i` be exported right away to some other tube? */
  canTopExport(state: BoardState, i: number, color: number): boolean {
    for (let k = 0; k < state.size; k++) {
      if (k === i) continue;
      const t = state.tubes[k];
      if (t.curtain || t.vine || t.balls.length >= t.capacity) continue;
      if (t.balls.length === 0 || state.getTopColor(k) === color) return true;
    }
    return false;
  },

  /**
   * TryPlanShuffle: returns the new full ball order for tube i (bottom→top) or null.
   * Frozen balls keep their slots; only unfrozen slots are permuted.
   */
  tryPlanShuffle(state: BoardState, i: number, rng: Rng): BallInstance[] | null {
    if (!ShuffleRules.isTubeEligible(state, i)) return null;
    const balls = state.tubes[i].balls;
    const freeSlots: number[] = [];
    balls.forEach((b, k) => {
      if (!((b.ice ?? 0) > 0)) freeSlots.push(k);
    });
    const free = freeSlots.map((k) => balls[k]);
    const sig = (arr: BallInstance[]) => arr.map((b) => b.color).join(',');
    const original = sig(free);
    const compose = (perm: BallInstance[]): BallInstance[] => {
      const out = balls.slice();
      freeSlots.forEach((slot, j) => (out[slot] = perm[j]));
      return out;
    };
    // TryBuildExportableOrder: sample deterministic permutations
    const tries = Math.min(240, factorial(free.length) * 2);
    let exportable: BallInstance[] | null = null;
    let different: BallInstance[] | null = null;
    for (let n = 0; n < tries; n++) {
      const perm = rng.shuffle(free.slice());
      if (sig(perm) === original) continue;
      const order = compose(perm);
      const top = order[order.length - 1];
      const canExport = !((top.ice ?? 0) > 0) && ShuffleRules.canTopExport(state, i, top.color);
      if (canExport && top.color !== balls[balls.length - 1].color) return order;
      if (canExport && !exportable) exportable = order;
      if (!different) different = order;
    }
    if (exportable) return exportable;
    if (different) return different;
    // BuildDifferentOrder: rotate the unfrozen balls until colors differ
    for (let r = 1; r < free.length; r++) {
      const rot = free.slice(r).concat(free.slice(0, r));
      if (sig(rot) !== original) return compose(rot);
    }
    return null;
  },

  /** apply plan in place; returns an undoable RecordStep (kind 'shuffle') */
  applyShuffle(state: BoardState, i: number, order: BallInstance[]): RecordStep {
    const t = state.tubes[i];
    const prev = t.balls.map(cloneBall);
    t.balls = order.map((b) => b);
    const step: RecordStep = {
      kind: 'shuffle',
      fromTube: i,
      toTube: i,
      count: 0,
      colorId: 0,
      revealedQuestionBallIds: [],
      thawedFrozenDeltas: [],
      unlockedVineTubeIds: [],
      unlockedCurtainTubeIds: [],
      wasTargetCompletedAfter: false,
      shuffleSnapshot: { tubeIndex: i, prevUnfrozenOrder: prev },
      completedTubes: [],
    };
    // whatever lands on top must be visible; hidden balls elsewhere stay hidden
    const top = t.balls[t.balls.length - 1];
    if (top && top.hidden) {
      delete top.hidden;
      step.revealedQuestionBallIds.push(top.id);
    }
    if (state.isComplete(i)) {
      step.wasTargetCompletedAfter = true;
      state.onTubeFull(i, step);
    }
    return step;
  },

  undoShuffle(state: BoardState, step: RecordStep): void {
    if (!step.shuffleSnapshot) return;
    for (const k of step.unlockedVineTubeIds) state.tubes[k].vine = true;
    for (const k of step.unlockedCurtainTubeIds) state.tubes[k].curtain = true;
    state.tubes[step.shuffleSnapshot.tubeIndex].balls = step.shuffleSnapshot.prevUnfrozenOrder.map(cloneBall);
  },
};

function factorial(n: number): number {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}
