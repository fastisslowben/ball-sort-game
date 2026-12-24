// BehavioralFeedbackRules — consecutive full-tube combo (Good → Perfect) and fly-star scoring
// (design spec §6.4). Pure logic, no rendering.
import { POSITIVE_FEEDBACK, PRAISE_WORDS, VOICE_KEYS, type VoiceKey } from '../core/constants';

export interface PraiseEvent {
  combo: number; // 1..n
  tier: number; // 1..5 (Perfect for 5+)
  word: string;
  voice: VoiceKey;
  stars: number; // fly-stars to emit
  praise: boolean; // whether to show banner + voice
}

export class BehavioralFeedbackRules {
  startedSteps = 0;
  private lastFullStep = -Infinity;
  combo = 0;
  starScore = 0;
  private excludedColors = new Set<number>();

  constructor(private cfg = POSITIVE_FEEDBACK) {}

  /** ExcludeInitialColor: tubes already sealed at spawn never count */
  excludeInitialColor(color: number): void {
    this.excludedColors.add(color);
  }

  reset(): void {
    this.startedSteps = 0;
    this.lastFullStep = -Infinity;
    this.combo = 0;
    this.starScore = 0;
    this.excludedColors.clear();
  }

  /** call once per committed move; returns the step number */
  onMoveStarted(): number {
    this.startedSteps += 1;
    return this.startedSteps;
  }

  /** undo breaks the streak so praise cannot be farmed */
  onUndo(): void {
    this.combo = 0;
    this.lastFullStep = -Infinity;
  }

  /**
   * A tube became full at `step` (with `completionRate` = sealed / total color tubes).
   * Combo grows when the gap to the previous full tube is ≤ interval_steps.
   */
  onTubeFull(step: number, color: number, completionRate: number): PraiseEvent | null {
    if (this.excludedColors.has(color)) return null;
    if (step - this.lastFullStep <= this.cfg.interval_steps) this.combo += 1;
    else this.combo = 1;
    this.lastFullStep = step;
    const tier = Math.min(this.combo, 5);
    this.starScore += 3;
    // single (non-chained) completions only get praised once the board is past the
    // warm-up window (start_step) or mostly solved (completion_rate); chains always do
    const praise = this.combo >= 2 || step >= this.cfg.start_step || completionRate >= this.cfg.completion_rate;
    return { combo: this.combo, tier, word: PRAISE_WORDS[tier - 1], voice: VOICE_KEYS[tier - 1], stars: 3, praise };
  }
}
