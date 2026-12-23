import { BEHAVIORAL_FEEDBACK_CONFIG, PRAISE_TIERS } from '../core/constants';

export interface PraiseTriggerResult {
  triggered: boolean;
  combo: number;
  tierIndex: number; // 0..4
  text: string;
  audioKey: string;
  color: string;
  glow: string;
  starsAwarded: number;
}

/**
 * Consecutive Full-Tube Combo & Praise Engine (ball_sort_design_spec.md 6.4)
 */
export class BehavioralFeedbackRules {
  public readonly maxIntervalSteps: number;
  public readonly excludeInitialColor: boolean;

  private lastFullStep: number | null = null;
  private combo = 0;
  private totalStars = 0;
  private completedCount = 0;

  constructor(
    maxIntervalSteps: number = BEHAVIORAL_FEEDBACK_CONFIG.intervalSteps,
    excludeInitialColor: boolean = BEHAVIORAL_FEEDBACK_CONFIG.excludeInitialColor
  ) {
    this.maxIntervalSteps = maxIntervalSteps;
    this.excludeInitialColor = excludeInitialColor;
  }

  public reset(): void {
    this.lastFullStep = null;
    this.combo = 0;
    this.totalStars = 0;
    this.completedCount = 0;
  }

  public getCombo(): number {
    return this.combo;
  }

  public getTotalStars(): number {
    return this.totalStars;
  }

  public getCompletedCount(): number {
    return this.completedCount;
  }

  /**
   * Called when a tube becomes full & pure-colored at move step `startedSteps`.
   */
  public onTubeCompleted(
    startedSteps: number,
    wasInitialCompleted = false
  ): PraiseTriggerResult {
    if (this.excludeInitialColor && wasInitialCompleted) {
      return {
        triggered: false,
        combo: this.combo,
        tierIndex: 0,
        text: '',
        audioKey: '',
        color: '#FFFFFF',
        glow: '#000000',
        starsAwarded: 0,
      };
    }

    this.completedCount++;
    if (
      this.lastFullStep !== null &&
      startedSteps - this.lastFullStep <= this.maxIntervalSteps
    ) {
      this.combo++;
    } else {
      this.combo = 1;
    }
    this.lastFullStep = startedSteps;

    const tierIndex = Math.min(PRAISE_TIERS.length - 1, Math.max(0, this.combo - 1));
    const tier = PRAISE_TIERS[tierIndex];
    const starsAwarded = 3 + tierIndex; // 3..7 stars flying to HUD
    this.totalStars += starsAwarded;

    return {
      triggered: true,
      combo: this.combo,
      tierIndex,
      text: tier.text,
      audioKey: tier.audioKey,
      color: tier.color,
      glow: tier.glow,
      starsAwarded,
    };
  }

  /**
   * When undo breaks a previously completed tube, gracefully roll back streak count.
   */
  public onTubeUncompleted(): void {
    this.completedCount = Math.max(0, this.completedCount - 1);
    this.combo = Math.max(0, this.combo - 1);
    if (this.combo === 0) {
      this.lastFullStep = null;
    }
  }
}
