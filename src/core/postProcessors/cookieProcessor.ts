// FortuneCookie processor: binds one color; sealing a tube of it pops a cookie once per level.
import { AdditionalModeFlags, type LevelData, type RecordStep } from '../types';
import type { BoardState } from '../boardState';
import type { Rng } from '../rng';
import type { IGamePostProcessor } from './types';

export const cookieProcessor: IGamePostProcessor = {
  flag: AdditionalModeFlags.Cookie,
  name: 'Cookie',
  apply(level: LevelData, rng: Rng) {
    level.cookieColor = rng.int(1, level.colors);
  },
};

export const FORTUNES = [
  'Small steps sort big piles.',
  'Every color finds its home.',
  'Calm hands, clear mind.',
  'Today an empty tube is a gift.',
  'Order is just patience in motion.',
  'Your next move is a good one.',
  'Breathe in, sort out.',
  'Luck favors the tidy.',
];

export function cookieTriggered(state: BoardState, step: RecordStep, cookieColor: number | undefined, alreadyCollected: boolean): boolean {
  if (!cookieColor || alreadyCollected) return false;
  return step.completedTubes.some((i) => state.tubes[i].balls[0]?.color === cookieColor);
}
