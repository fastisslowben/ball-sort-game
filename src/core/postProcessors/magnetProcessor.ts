// Magnet processor: marks one ball; when it lands in a pure tube, same-color free balls
// are teleported in to fill the tube. Recorded as an atomic 'magnet' step.
import { AdditionalModeFlags, type LevelData, type RecordStep } from '../types';
import type { BoardState } from '../boardState';
import type { Rng } from '../rng';
import { type IGamePostProcessor, nonEmptyTubeIdx } from './types';

export const magnetProcessor: IGamePostProcessor = {
  flag: AdditionalModeFlags.Magnet,
  name: 'Magnet',
  apply(level: LevelData, rng: Rng) {
    markMagnetBall(level, rng);
  },
};

export function markMagnetBall(level: LevelData, rng: Rng): void {
  const tubes = nonEmptyTubeIdx(level).filter((i) => !level.tubes[i].curtain && !level.tubes[i].vine);
  if (!tubes.length) return;
  const t = level.tubes[rng.pick(tubes)];
  t.balls[t.balls.length - 1].magnet = true;
}

/** After a move: if the magnet ball landed on a monochrome tube, pull same-color balls in. */
export function resolveMagnet(state: BoardState, moveStep: RecordStep): RecordStep | null {
  const to = moveStep.toTube;
  const dst = state.tubes[to];
  const landed = dst.balls.slice(dst.balls.length - moveStep.count);
  const magnetBall = landed.find((b) => b.magnet);
  if (!magnetBall) return null;
  const color = magnetBall.color;
  if (!dst.balls.every((b) => b.color === color)) return null;
  let need = dst.capacity - dst.balls.length;
  if (need <= 0) return null;
  const snapshot: NonNullable<RecordStep['magnetSnapshot']> = [];
  const picks: Array<{ tube: number; slot: number }> = [];
  for (let i = 0; i < state.size && need > 0; i++) {
    if (i === to) continue;
    const t = state.tubes[i];
    if (t.curtain || t.vine || state.isComplete(i)) continue;
    for (let s = t.balls.length - 1; s >= 0 && need > 0; s--) {
      const b = t.balls[s];
      if (b.color === color && !((b.ice ?? 0) > 0)) {
        picks.push({ tube: i, slot: s });
        need--;
      }
    }
  }
  if (!picks.length) return null;
  // remove from highest slot first so lower slot indices stay valid
  picks.sort((a, b) => a.tube - b.tube || b.slot - a.slot);
  const step: RecordStep = {
    kind: 'magnet', fromTube: -1, toTube: to, count: picks.length, colorId: color,
    revealedQuestionBallIds: [], thawedFrozenDeltas: [], unlockedVineTubeIds: [], unlockedCurtainTubeIds: [],
    wasTargetCompletedAfter: false, magnetSnapshot: snapshot, completedTubes: [],
  };
  for (const p of picks) {
    const [ball] = state.tubes[p.tube].balls.splice(p.slot, 1);
    if (ball.hidden) {
      delete ball.hidden;
      step.revealedQuestionBallIds.push(ball.id);
    }
    snapshot.push({ ballId: ball.id, fromTube: p.tube, fromSlot: p.slot });
    dst.balls.push(ball);
  }
  delete magnetBall.magnet;
  state.revealTops(step);
  if (state.isComplete(to)) {
    step.wasTargetCompletedAfter = true;
    state.onTubeFull(to, step);
  }
  return step;
}

export function undoMagnet(state: BoardState, step: RecordStep, magnetBallId: string | null): void {
  for (const i of step.unlockedVineTubeIds) state.tubes[i].vine = true;
  for (const i of step.unlockedCurtainTubeIds) state.tubes[i].curtain = true;
  const dst = state.tubes[step.toTube];
  const snap = step.magnetSnapshot ?? [];
  const pulled = dst.balls.splice(dst.balls.length - snap.length, snap.length);
  // re-insert in reverse order of removal
  for (let k = snap.length - 1; k >= 0; k--) {
    const s = snap[k];
    state.tubes[s.fromTube].balls.splice(s.fromSlot, 0, pulled[k]);
  }
  for (const id of step.revealedQuestionBallIds) {
    for (const t of state.tubes) for (const b of t.balls) if (b.id === id) b.hidden = true;
  }
  if (magnetBallId) {
    for (const t of state.tubes) for (const b of t.balls) if (b.id === magnetBallId) b.magnet = true;
  }
}
