import type { LevelData } from '../types';
import type { Rng } from '../rng';
import type { AdditionalModeFlags } from '../types';

/** Uniform pluggable post-processor contract (dev spec §1.2 IGamePostProcessor). */
export interface IGamePostProcessor {
  readonly flag: AdditionalModeFlags;
  readonly name: string;
  apply(level: LevelData, rng: Rng): void;
}

export function nonEmptyTubeIdx(level: LevelData): number[] {
  return level.tubes.map((t, i) => (t.balls.length > 0 ? i : -1)).filter((i) => i >= 0);
}
