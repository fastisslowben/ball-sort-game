// Vine processor: locks N tubes (Lv5: 1, Lv71: 2, Lv89: 3, Lv120: 4); each completion unlocks one.
import { AdditionalModeFlags, type LevelData } from '../types';
import type { Rng } from '../rng';
import { type IGamePostProcessor, nonEmptyTubeIdx } from './types';

export function vineCountForLevel(level: number): number {
  if (level >= 120) return 4;
  if (level >= 89) return 3;
  if (level >= 71) return 2;
  if (level >= 5) return 1;
  return 0;
}

export const vineProcessor: IGamePostProcessor = {
  flag: AdditionalModeFlags.Vine,
  name: 'Vine',
  apply(level: LevelData, rng: Rng) {
    const n = Math.max(1, Math.min(vineCountForLevel(level.level), Math.floor(level.colors / 3)));
    const filled = rng.shuffle(nonEmptyTubeIdx(level));
    for (const i of filled.slice(0, n)) level.tubes[i].vine = true;
  },
};
