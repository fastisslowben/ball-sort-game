// LimitOut processor: one tube may export only 4 times (vine01..04 peel stages).
import { AdditionalModeFlags, type LevelData } from '../types';
import type { Rng } from '../rng';
import { type IGamePostProcessor, nonEmptyTubeIdx } from './types';

export const LIMIT_OUT_LAYERS = 4;

export const limitOutProcessor: IGamePostProcessor = {
  flag: AdditionalModeFlags.LimitOut,
  name: 'LimitOut',
  apply(level: LevelData, rng: Rng) {
    const i = rng.pick(nonEmptyTubeIdx(level));
    level.tubes[i].limitOut = LIMIT_OUT_LAYERS;
  },
};
