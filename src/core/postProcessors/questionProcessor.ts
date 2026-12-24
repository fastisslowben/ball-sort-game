// Question (blind ball) processor with 17 QuestionLayout mask templates.
// mask[p] — p counts from the TOP of a full tube (p = 0 is the top ball, always revealed).
import { AdditionalModeFlags, type LevelData } from '../types';
import type { Rng } from '../rng';
import { type IGamePostProcessor, nonEmptyTubeIdx } from './types';

export const QUESTION_LAYOUTS: number[][] = [
  [0, 1, 1, 1], [0, 1, 0, 1], [0, 0, 1, 1], [0, 1, 1, 0], [0, 0, 0, 1], [0, 0, 1, 0],
  [0, 1, 0, 0], [0, 0, 0, 0],
  [0, 1, 1, 1, 1, 1], [0, 1, 0, 1, 0, 1], [0, 0, 1, 1, 0, 1], [0, 1, 1, 0, 1, 1],
  [0, 1, 1, 1, 1, 1, 1, 1], [0, 1, 0, 1, 0, 1, 0, 1], [0, 0, 1, 1, 0, 0, 1, 1],
  [0, 1, 1, 0, 0, 1, 1, 0], [0, 0, 0, 1, 1, 1, 1, 1],
];

/** dev spec §2.2 mapping: isHidden = mask[capacity - 1 - slotIndex] === 1, top slot forced visible */
export function isHiddenSlot(mask: number[], capacity: number, slotIndex: number, ballCount: number): boolean {
  if (slotIndex === ballCount - 1) return false;
  const p = capacity - 1 - slotIndex;
  return (mask[p] ?? 0) === 1;
}

export function applyMask(level: LevelData, tubeIndex: number, mask: number[]): void {
  const t = level.tubes[tubeIndex];
  t.balls.forEach((b, slot) => {
    if (isHiddenSlot(mask, t.capacity, slot, t.balls.length)) b.hidden = true;
    else delete b.hidden;
  });
}

export const questionProcessor: IGamePostProcessor = {
  flag: AdditionalModeFlags.Question,
  name: 'Question',
  apply(level: LevelData, rng: Rng) {
    const candidates = QUESTION_LAYOUTS.filter((m) => m.length === level.capacity && m.some((v) => v === 1));
    const pool = candidates.length ? candidates : QUESTION_LAYOUTS.slice(0, 7);
    for (const i of nonEmptyTubeIdx(level)) {
      if (rng.chance(0.75)) applyMask(level, i, rng.pick(pool));
    }
  },
};
