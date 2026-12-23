import { FULL_EFFECT_VIBRATION_DELAY_MS } from '../core/constants';
import { FullTubeEffectId } from '../core/types';

export type VibrationTiming =
  | 'SelectTube'
  | 'CancelMove'
  | 'MoveLand'
  | 'TubeComplete'
  | 'LevelWin'
  | 'InvalidLock';

const PATTERNS: Record<VibrationTiming, number[]> = {
  SelectTube: [8],
  CancelMove: [6],
  MoveLand: [10],
  TubeComplete: [18, 24, 12],
  LevelWin: [20, 35, 35],
  InvalidLock: [15, 20, 15],
};

/**
 * Hardware Haptics & Web Vibration API Scheduler (ball_sort_ingame_vfx_feedback_spec.md 7.2)
 */
export class HapticSystem {
  private enabled = true;
  private timers: number[] = [];
  public triggeredEvents: Array<{ timing: VibrationTiming; timestamp: number }> = [];

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.cancelScheduled();
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public trigger(timing: VibrationTiming): void {
    if (!this.enabled) return;
    this.triggeredEvents.push({ timing, timestamp: Date.now() });
    if (this.triggeredEvents.length > 30) this.triggeredEvents.shift();

    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(PATTERNS[timing]);
      } catch {
        // Silently degrade if browser blocks vibrate
      }
    }
  }

  /**
   * Schedule TubeComplete haptic aligned strictly to stopper/candle contact frame
   * (none: +200ms, stopper: +360ms, candle: +360ms).
   */
  public scheduleTubeComplete(effectId: FullTubeEffectId): number {
    const delay = FULL_EFFECT_VIBRATION_DELAY_MS[effectId] ?? 360;
    if (!this.enabled) return delay;
    const id = window.setTimeout(() => {
      this.trigger('TubeComplete');
    }, delay);
    this.timers.push(id);
    return delay;
  }

  public cancelScheduled(): void {
    for (const id of this.timers) {
      clearTimeout(id);
    }
    this.timers = [];
  }
}
