// Frozen processor: adds 1-2 ice layers to a few balls; every valid move cracks one layer.
import { AdditionalModeFlags, type LevelData } from '../types';
import type { Rng } from '../rng';
import { type IGamePostProcessor, nonEmptyTubeIdx } from './types';

export const frozenProcessor: IGamePostProcessor = {
  flag: AdditionalModeFlags.Frozen,
  name: 'Frozen',
  apply(level: LevelData, rng: Rng) {
    const tubes = rng.shuffle(nonEmptyTubeIdx(level));
    const n = Math.min(tubes.length, 2 + Math.floor(level.colors / 4));
    for (const i of tubes.slice(0, n)) {
      const t = level.tubes[i];
      const slot = rng.int(0, Math.max(0, t.balls.length - 2)); // never the very top at spawn
      t.balls[slot].ice = rng.int(1, 2);
    }
  },
};
