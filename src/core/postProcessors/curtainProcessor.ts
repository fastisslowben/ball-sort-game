// Curtain processor: covers 1-2 filled tubes; each completed tube opens one curtain.
import { AdditionalModeFlags, type LevelData } from '../types';
import type { Rng } from '../rng';
import { type IGamePostProcessor, nonEmptyTubeIdx } from './types';

export const curtainProcessor: IGamePostProcessor = {
  flag: AdditionalModeFlags.Curtain,
  name: 'Curtain',
  apply(level: LevelData, rng: Rng) {
    const filled = rng.shuffle(nonEmptyTubeIdx(level));
    const n = level.colors >= 8 ? 2 : 1;
    for (const i of filled.slice(0, n)) level.tubes[i].curtain = true;
  },
};
