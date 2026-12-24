// HapticSystem — VibrationTiming → navigator.vibrate patterns with delay-aligned scheduling
// (VFX spec §7.2). Silently degrades when the Vibration API is missing.
import { VIBRATION_CONFIG, type VibrationTiming } from '../core/constants';

export class HapticSystem {
  enabled = true;
  log: Array<{ node: VibrationTiming; t: number }> = [];
  private timers: number[] = [];

  fire(node: VibrationTiming, delayMs = 0): void {
    const cfg = VIBRATION_CONFIG[node];
    if (!this.enabled || !cfg || cfg.enabled !== 1) return;
    const go = () => {
      this.log.push({ node, t: performance.now() });
      if (this.log.length > 64) this.log.shift();
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(cfg.pattern);
      } catch {
        /* unsupported: silent */
      }
    };
    if (delayMs <= 0) go();
    else this.timers.push(window.setTimeout(go, delayMs));
  }

  cancelAll(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }
}
