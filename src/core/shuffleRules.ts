import { BoardState } from './boardState';
import { BallInstance } from './types';

export interface ShufflePlan {
  tubeIndex: number;
  prevUnfrozenOrder: BallInstance[];
  nextBalls: BallInstance[];
  exportable: boolean;
}

/**
 * Determine if a tube is eligible for Shuffle prop (ball_sort_design_spec.md 6.3):
 * Must be non-empty, not completed, not curtain-closed, not vine-locked,
 * and contain at least 2 distinct colors among unfrozen balls.
 */
export function isTubeEligibleForShuffle(state: BoardState, tubeIndex: number): boolean {
  const t = state.getTube(tubeIndex);
  if (!t || t.balls.length === 0) return false;
  if (t.isCompleted || state.isTubeCompletedPure(tubeIndex)) return false;
  if (t.isCurtainClosed || t.vineLocks > 0) return false;

  const colors = new Set<number>();
  for (const b of t.balls) {
    if (b.iceLayers === 0) {
      colors.add(b.colorId);
    }
  }
  return colors.size >= 2;
}

export function getEligibleShuffleTubes(state: BoardState): number[] {
  const list: number[] = [];
  for (let i = 0; i < state.getTubeCount(); i++) {
    if (isTubeEligibleForShuffle(state, i)) list.push(i);
  }
  return list;
}

/**
 * Check if a candidate top color can be immediately exported to at least one
 * other legal tube on the board.
 */
export function canTopExport(state: BoardState, tubeIndex: number, topColorId: number): boolean {
  const n = state.getTubeCount();
  for (let j = 0; j < n; j++) {
    if (j === tubeIndex) continue;
    const dst = state.getTube(j);
    if (dst.isCurtainClosed || dst.vineLocks > 0 || dst.isCompleted) continue;
    if (dst.balls.length >= dst.capacity) continue;
    if (dst.balls.length === 0) return true;
    const dstTop = dst.balls[dst.balls.length - 1];
    if (!dstTop.isHidden && dstTop.colorId === topColorId) return true;
  }
  return false;
}

function isSameColorSequence(a: BallInstance[], b: BallInstance[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].colorId !== b[i].colorId) return false;
  }
  return true;
}

/**
 * Deterministic-capable Shuffle planner (ball_sort_design_spec.md 6.3):
 * 1. Keep frozen balls pinned in their exact slots.
 * 2. Prioritize an exportable top color via TryBuildExportableOrder.
 * 3. Fallback to BuildDifferentOrder guaranteeing a strictly new sequence.
 */
export function tryPlanShuffle(
  state: BoardState,
  tubeIndex: number,
  rng: () => number = Math.random
): ShufflePlan | null {
  if (!isTubeEligibleForShuffle(state, tubeIndex)) return null;

  const tube = state.getTube(tubeIndex);
  const unfrozenIndices: number[] = [];
  const prevUnfrozenOrder: BallInstance[] = [];

  for (let i = 0; i < tube.balls.length; i++) {
    if (tube.balls[i].iceLayers === 0) {
      unfrozenIndices.push(i);
      prevUnfrozenOrder.push({ ...tube.balls[i] });
    }
  }
  if (unfrozenIndices.length < 2) return null;

  const topSlotIdx = unfrozenIndices[unfrozenIndices.length - 1];
  const isTopFree = topSlotIdx === tube.balls.length - 1;

  // Step 1: TryBuildExportableOrder (pick an unfrozen ball whose color can immediately export)
  let chosen: BallInstance[] | null = null;
  let exportable = false;

  if (isTopFree) {
    const exportableCandidates = prevUnfrozenOrder
      .map((b, idx) => ({ b, idx }))
      .filter(({ b }) => canTopExport(state, tubeIndex, b.colorId));

    // Prefer a top color different from current top if possible
    const currentTopColor = prevUnfrozenOrder[prevUnfrozenOrder.length - 1].colorId;
    exportableCandidates.sort((a, b) => {
      const aDiff = a.b.colorId !== currentTopColor ? 0 : 1;
      const bDiff = b.b.colorId !== currentTopColor ? 0 : 1;
      return aDiff - bDiff;
    });

    for (const cand of exportableCandidates) {
      const rest = prevUnfrozenOrder.filter((_, idx) => idx !== cand.idx).map((b) => ({ ...b }));
      // Deterministic Fisher-Yates shuffle on rest
      for (let i = rest.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = rest[i];
        rest[i] = rest[j];
        rest[j] = tmp;
      }
      const attempt = [...rest, { ...cand.b }];
      if (!isSameColorSequence(attempt, prevUnfrozenOrder)) {
        chosen = attempt;
        exportable = true;
        break;
      }
      // If rest had only 1 color and cand was same as current top, rotate rest if possible
      if (rest.length >= 2) {
        const rotated = [...rest.slice(1), rest[0], { ...cand.b }];
        if (!isSameColorSequence(rotated, prevUnfrozenOrder)) {
          chosen = rotated;
          exportable = true;
          break;
        }
      }
    }
  }

  // Step 2: Fallback BuildDifferentOrder
  if (!chosen) {
    const attempt = prevUnfrozenOrder.map((b) => ({ ...b }));
    for (let tries = 0; tries < 12; tries++) {
      for (let i = attempt.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = attempt[i];
        attempt[i] = attempt[j];
        attempt[j] = tmp;
      }
      if (!isSameColorSequence(attempt, prevUnfrozenOrder)) {
        chosen = attempt.map((b) => ({ ...b }));
        break;
      }
    }
    if (!chosen) {
      // Guaranteed different order by swapping first two differing colors
      const forced = prevUnfrozenOrder.map((b) => ({ ...b }));
      const firstColor = forced[0].colorId;
      const diffIdx = forced.findIndex((b) => b.colorId !== firstColor);
      if (diffIdx > 0) {
        const tmp = forced[0];
        forced[0] = forced[diffIdx];
        forced[diffIdx] = tmp;
      }
      chosen = forced;
    }
    if (isTopFree) {
      exportable = canTopExport(state, tubeIndex, chosen[chosen.length - 1].colorId);
    }
  }

  // Reconstruct full tube ball list keeping frozen balls pinned
  const nextBalls = tube.balls.map((b) => ({ ...b }));
  for (let k = 0; k < unfrozenIndices.length; k++) {
    const slot = unfrozenIndices[k];
    const ball = { ...chosen[k] };
    // New top ball is always revealed
    if (slot === nextBalls.length - 1) {
      ball.isHidden = false;
    }
    nextBalls[slot] = ball;
  }

  return {
    tubeIndex,
    prevUnfrozenOrder,
    nextBalls,
    exportable,
  };
}
