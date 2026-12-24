// DifficultyAssistSystem: replay counting with a minimum-steps gate, StrategyTube (free
// whole tube) and StrategyChange (backup level) with cooldown & daily cap (design spec §6.5).
import { DIFFICULTY_ASSIST, ITEMS_CONFIG } from '../core/constants';
import { dateKey } from '../core/rng';
import type { SaveDataV3 } from '../core/types';

export type AssistOffer = { kind: 'tube' } | { kind: 'change' } | null;

export const DifficultyAssist = {
  /** restart pressed: only counts if the player actually tried (≥ replayMinSteps moves) */
  onRestart(save: SaveDataV3, movesThisAttempt: number): void {
    if (movesThisAttempt >= DIFFICULTY_ASSIST.replayMinSteps) save.difficultyAssistState.replayCount += 1;
  },

  onLevelChanged(save: SaveDataV3): void {
    save.difficultyAssistState.replayCount = 0;
    save.difficultyAssistState.inheritAddTubeDepth = 0;
  },

  evaluate(save: SaveDataV3, levelKey: string, now: number, enableChange = true): AssistOffer {
    const s = save.difficultyAssistState;
    const dk = dateKey(now);
    if (s.dayKey !== dk) {
      s.dayKey = dk;
      s.dayCount = 0;
    }
    if (s.replayCount < DIFFICULTY_ASSIST.replayThreshold) return null;
    if (s.triggeredLevelKeys.includes(levelKey)) return null;
    if (s.lastTriggerTs > 0 && now - s.lastTriggerTs < DIFFICULTY_ASSIST.trigger_interval * 1000) return null;
    if (s.dayCount >= DIFFICULTY_ASSIST.day_trigger_limit) return null;
    return enableChange && s.replayCount > DIFFICULTY_ASSIST.replayThreshold ? { kind: 'change' } : { kind: 'tube' };
  },

  markTriggered(save: SaveDataV3, levelKey: string, now: number, kind: 'tube' | 'change'): void {
    const s = save.difficultyAssistState;
    s.lastTriggerTs = now;
    s.dayCount += 1;
    s.triggeredLevelKeys.push(levelKey);
    if (s.triggeredLevelKeys.length > 50) s.triggeredLevelKeys.shift();
    if (kind === 'tube') s.wholeTubeGranted += 1;
    else s.replacePoolCursor += 1;
    s.replayCount = 0;
  },

  /** ResolveCanAddMoreTube: per-level manual add-tube limit */
  resolveCanAddMoreTube(addedThisLevel: number): boolean {
    return addedThisLevel < ITEMS_CONFIG.addTubeLimitPerLevel;
  },

  /** ResolveReplaceInheritAddTubeDepth: replaced levels keep previously granted depth */
  resolveReplaceInheritAddTubeDepth(save: SaveDataV3, addedThisLevel: number, isReplaceFlow: boolean): number {
    if (!isReplaceFlow) return 0;
    save.difficultyAssistState.inheritAddTubeDepth = Math.max(save.difficultyAssistState.inheritAddTubeDepth, addedThisLevel);
    return save.difficultyAssistState.inheritAddTubeDepth;
  },
};
