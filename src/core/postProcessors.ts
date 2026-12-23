import { QUESTION_LAYOUTS } from './constants';
import { AdditionalModeFlags, LevelConfig, TubeState } from './types';

export interface PostProcessorContext {
  levelId: number;
  capacity: number;
  flags: number;
  rng: () => number;
  cookieColorId?: number;
}

export interface IGamePostProcessor {
  readonly flag: AdditionalModeFlags;
  readonly name: string;
  apply(tubes: TubeState[], ctx: PostProcessorContext): void;
}

/**
 * 1. Question Mystery Ball Processor
 * Strictly enforces dev_spec 2.2 mask mapping:
 * mask[0] is TOP ball (always 0 = visible).
 * For slotIndex in 0..capacity-1: isHidden = mask[capacity - 1 - slotIndex] === 1,
 * with top ball (slotIndex === balls.length - 1) ALWAYS forced false.
 */
export class QuestionPostProcessor implements IGamePostProcessor {
  public readonly flag = AdditionalModeFlags.Question;
  public readonly name = 'Question';

  public apply(tubes: TubeState[], ctx: PostProcessorContext): void {
    // Filter masks matching capacity (fallback to first 7 4-slot masks or pad)
    const matching = QUESTION_LAYOUTS.filter((m) => m.length === ctx.capacity);
    const pool = matching.length > 0 ? matching : QUESTION_LAYOUTS.slice(0, 7);

    let applied = 0;
    for (let i = 0; i < tubes.length; i++) {
      const t = tubes[i];
      if (t.balls.length < 2 || t.isCompleted) continue;
      // Apply mask to ~60% of colored tubes (at least 2 tubes)
      if (applied < 2 || ctx.rng() < 0.6) {
        const mask = applied === 0 ? pool[0] : pool[Math.floor(ctx.rng() * pool.length)];
        const topIdx = t.balls.length - 1;
        for (let slotIndex = 0; slotIndex < t.balls.length; slotIndex++) {
          if (slotIndex === topIdx) {
            t.balls[slotIndex].isHidden = false;
          } else {
            const fromTop = t.balls.length - 1 - slotIndex;
            const maskVal = fromTop < mask.length ? mask[fromTop] : 1;
            t.balls[slotIndex].isHidden = maskVal === 1;
          }
        }
        applied++;
      }
    }
  }
}

/**
 * 2. Curtain Covered Tube Processor
 * Covers 1-2 non-empty, non-completed tubes with a velvet curtain.
 * Completing any normal tube automatically opens 1 curtain tube.
 */
export class CurtainPostProcessor implements IGamePostProcessor {
  public readonly flag = AdditionalModeFlags.Curtain;
  public readonly name = 'Curtain';

  public apply(tubes: TubeState[], ctx: PostProcessorContext): void {
    const candidates = tubes.filter(
      (t) => t.balls.length > 0 && !t.isCompleted && t.vineLocks === 0
    );
    if (candidates.length < 3) return;
    const count = ctx.levelId >= 60 && candidates.length >= 6 ? 2 : 1;
    // Choose from the last filled tubes so initial board still has plenty of legal moves
    for (let k = 0; k < count; k++) {
      const target = candidates[candidates.length - 1 - k];
      if (target) {
        target.isCurtainClosed = true;
      }
    }
  }
}

/**
 * 3. Frozen Ball Processor
 * Encases 1-3 balls (preferring non-all-top so board remains playable) in 1-2 layers of ice.
 * Every valid move on other tubes thaws 1 layer of ice on frozen top balls.
 */
export class FrozenPostProcessor implements IGamePostProcessor {
  public readonly flag = AdditionalModeFlags.Frozen;
  public readonly name = 'Frozen';

  public apply(tubes: TubeState[], ctx: PostProcessorContext): void {
    const filled = tubes.filter(
      (t) => t.balls.length >= 2 && !t.isCompleted && !t.isCurtainClosed && t.vineLocks === 0
    );
    if (filled.length < 2) return;
    const targetCount = Math.min(filled.length - 1, ctx.levelId >= 40 ? 3 : 2);
    for (let k = 0; k < targetCount; k++) {
      const t = filled[k];
      const topSlot = t.balls.length - 1;
      // Freeze the top ball on 1 tube (1 layer) and second-from-top on others (1-2 layers)
      const slot = k === 0 ? topSlot : Math.max(0, topSlot - 1);
      t.balls[slot].iceLayers = k === 0 ? 1 : 2;
      t.balls[slot].isHidden = false;
    }
  }
}

/**
 * 4. Vine Locked Tube Processor
 * Locks 1-4 tubes with thorny botanical vines (Lv5: 1, Lv71: 2, Lv89: 3, Lv120+: 4).
 * Completing any other tube unlocks 1 vine lock.
 */
export class VinePostProcessor implements IGamePostProcessor {
  public readonly flag = AdditionalModeFlags.Vine;
  public readonly name = 'Vine';

  public apply(tubes: TubeState[], ctx: PostProcessorContext): void {
    // Prefer locking 1 empty tube or 1 filled tube while keeping >= 1 empty tube open
    const emptyTubes = tubes.filter((t) => t.balls.length === 0 && !t.isCurtainClosed);
    const filledTubes = tubes.filter((t) => t.balls.length > 0 && !t.isCompleted && !t.isCurtainClosed);

    let lockTargetCount = 1;
    if (ctx.levelId >= 120) lockTargetCount = 4;
    else if (ctx.levelId >= 89) lockTargetCount = 3;
    else if (ctx.levelId >= 71) lockTargetCount = 2;

    const maxSafeLocks = Math.max(1, Math.min(lockTargetCount, Math.floor(filledTubes.length / 2)));
    let locked = 0;
    // If >= 2 empty tubes, locking 1 empty tube creates authentic strategic pressure while keeping solvability high
    if (emptyTubes.length >= 2 && locked < maxSafeLocks) {
      emptyTubes[emptyTubes.length - 1].vineLocks = 1;
      locked++;
    }
    for (let i = filledTubes.length - 1; i >= 0 && locked < maxSafeLocks; i--) {
      if (filledTubes[i].vineLocks === 0) {
        filledTubes[i].vineLocks = 1;
        locked++;
      }
    }
  }
}

/**
 * 5. LimitOut Tube Processor
 * Adds a 4-stage vine exit counter on 1-2 filled tubes.
 */
export class LimitOutPostProcessor implements IGamePostProcessor {
  public readonly flag = AdditionalModeFlags.LimitOut;
  public readonly name = 'LimitOut';

  public apply(tubes: TubeState[], ctx: PostProcessorContext): void {
    const filled = tubes.filter(
      (t) => t.balls.length >= 3 && !t.isCompleted && !t.isCurtainClosed && t.vineLocks === 0
    );
    if (filled.length === 0) return;
    const count = ctx.levelId >= 70 && filled.length >= 4 ? 2 : 1;
    for (let i = 0; i < count; i++) {
      filled[i].limitOutRemaining = 4;
    }
  }
}

/**
 * 6. Magnet Ball Processor
 * Marks 1 ball (on top of a non-completed tube) as a Magnet Ball.
 * When moved to a valid target tube, pulls matching unlocked balls via teleport portal!
 */
export class MagnetPostProcessor implements IGamePostProcessor {
  public readonly flag = AdditionalModeFlags.Magnet;
  public readonly name = 'Magnet';

  public apply(tubes: TubeState[], _ctx: PostProcessorContext): void {
    const candidate = tubes.find(
      (t) =>
        t.balls.length > 0 &&
        !t.isCompleted &&
        !t.isCurtainClosed &&
        t.vineLocks === 0 &&
        t.balls[t.balls.length - 1].iceLayers === 0
    );
    if (candidate) {
      const top = candidate.balls[candidate.balls.length - 1];
      top.isMagnet = true;
      top.isHidden = false;
    }
  }
}

/**
 * 7. Fortune Cookie Processor
 * Binds one incomplete color on the board to award a collectible Fortune Cookie when completed.
 */
export class CookiePostProcessor implements IGamePostProcessor {
  public readonly flag = AdditionalModeFlags.Cookie;
  public readonly name = 'Cookie';

  public apply(tubes: TubeState[], ctx: PostProcessorContext): void {
    const colors = new Set<number>();
    for (const t of tubes) {
      if (t.isCompleted) continue;
      for (const b of t.balls) {
        colors.add(b.colorId);
      }
    }
    const list = Array.from(colors);
    if (list.length > 0) {
      ctx.cookieColorId = list[Math.floor(ctx.rng() * list.length)];
    }
  }
}

export const ALL_POST_PROCESSORS: readonly IGamePostProcessor[] = [
  new QuestionPostProcessor(),
  new CurtainPostProcessor(),
  new FrozenPostProcessor(),
  new VinePostProcessor(),
  new LimitOutPostProcessor(),
  new MagnetPostProcessor(),
  new CookiePostProcessor(),
];

export function applyPostProcessors(
  config: Pick<LevelConfig, 'levelId' | 'capacity' | 'flags'>,
  tubes: TubeState[],
  rng: () => number
): { cookieColorId?: number } {
  const ctx: PostProcessorContext = {
    levelId: config.levelId,
    capacity: config.capacity,
    flags: config.flags,
    rng,
  };
  for (const proc of ALL_POST_PROCESSORS) {
    if ((config.flags & proc.flag) !== 0) {
      proc.apply(tubes, ctx);
    }
  }
  return { cookieColorId: ctx.cookieColorId };
}
