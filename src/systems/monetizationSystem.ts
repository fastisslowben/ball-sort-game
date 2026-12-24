// Monetization: IadsConfigV2 interstitial policy (3 cooldown rules), banner policy,
// and a Mock Ad Adapter for fully testable rewarded / interstitial paths (dev spec §4.2).
import { BADS_DEFAULT, IADS_DEFAULT, TIMING } from '../core/constants';
import type { AdsState } from '../core/types';

export type InterstitialPoint = 'show_beforenext' | 'game_new' | 'game_replay';
export type BlockReason = 'remove_ads' | 'point_disabled' | 'newbie_protect' | 'win_gap' | 'show_gap_s' | 'rv_offtime' | null;

export interface IadsConfigV2 {
  win_count: number;
  show_gap_s: number;
  rv_offtime: number;
  win_gap: number;
  show_beforenext: boolean;
  game_new: boolean;
  game_replay: boolean;
}

export class InterstitialPolicy {
  constructor(
    public state: AdsState,
    public cfg: IadsConfigV2 = { ...IADS_DEFAULT },
  ) {}

  /**
   * @param mainWins total main-line wins including the one just finished
   *   (levels 1..win_count are protected: Lv6 "Next" is the first possible show)
   */
  evaluate(point: InterstitialPoint, nowMs: number, mainWins: number): { ok: boolean; reason: BlockReason } {
    if (this.state.removeAds) return { ok: false, reason: 'remove_ads' };
    if (!this.cfg[point]) return { ok: false, reason: 'point_disabled' };
    if (mainWins <= this.cfg.win_count) return { ok: false, reason: 'newbie_protect' };
    if (this.cfg.win_gap > 0 && point === 'show_beforenext' && this.state.winsSinceInterstitial < this.cfg.win_gap) {
      return { ok: false, reason: 'win_gap' };
    }
    if (this.state.lastInterstitialTs > 0 && nowMs - this.state.lastInterstitialTs < this.cfg.show_gap_s * 1000) {
      return { ok: false, reason: 'show_gap_s' };
    }
    if (this.state.lastRewardedTs > 0 && nowMs - this.state.lastRewardedTs < this.cfg.rv_offtime * 1000) {
      return { ok: false, reason: 'rv_offtime' };
    }
    return { ok: true, reason: null };
  }

  onWin(): void {
    this.state.winsSinceInterstitial += 1;
  }

  markShown(nowMs: number): void {
    this.state.lastInterstitialTs = nowMs;
    this.state.winsSinceInterstitial = 0;
  }

  /** only a granted reward starts the rv_offtime protection window */
  markRewardGranted(nowMs: number): void {
    this.state.lastRewardedTs = nowMs;
  }
}

export class BannerPolicy {
  suppressDepth = 0;
  constructor(public cfg = { ...BADS_DEFAULT }) {}
  shouldShow(mainWins: number, removeAds: boolean, lowRam = false): boolean {
    if (removeAds) return false;
    if (this.cfg.ram_limited > 0 && lowRam) return false;
    if (this.suppressDepth > 0) return false;
    return mainWins >= this.cfg.win_count;
  }
  beginResultFlowBannerSuppression(): void {
    this.suppressDepth++;
  }
  endResultFlowBannerSuppression(): void {
    this.suppressDepth = Math.max(0, this.suppressDepth - 1);
  }
}

export type MockAdMode = 'normal' | 'close' | 'fail' | 'timeout';
export type RewardOutcome = 'Granted' | 'Cancelled' | 'Failed' | 'Timeout';
export type RewardPlacement =
  | 'undo_refill' | 'add_tube' | 'shuffle' | 'skip_level' | 'skin_unlock' | 'calendar_makeup' | 'streak_restore' | 'wheel_spin' | 'coins_double';

export const REWARD_PLACEMENTS: RewardPlacement[] = [
  'undo_refill', 'add_tube', 'shuffle', 'skip_level', 'skin_unlock', 'calendar_makeup', 'streak_restore', 'wheel_spin', 'coins_double',
];

export interface AdHooks {
  onAdOpen(): void; // freeze timers, mute audio, lock input
  onAdClose(): void;
}

/** Mock Ad Adapter: normal 1.5 s playback / closed midway / load failure / timeout */
export class MockAdAdapter {
  mode: MockAdMode = 'normal';
  playMs = 1500;
  pending = false;
  log: Array<{ kind: string; placement: string; outcome: string; t: number }> = [];

  constructor(private hooks: AdHooks, private now: () => number = () => Date.now()) {}

  showRewarded(placement: RewardPlacement): Promise<RewardOutcome> {
    if (this.pending) return Promise.resolve('Cancelled');
    this.pending = true;
    this.hooks.onAdOpen();
    return new Promise((resolve) => {
      const finish = (o: RewardOutcome) => {
        this.pending = false;
        this.hooks.onAdClose();
        this.log.push({ kind: 'rewarded', placement, outcome: o, t: this.now() });
        resolve(o);
      };
      if (this.mode === 'fail') setTimeout(() => finish('Failed'), 300);
      else if (this.mode === 'close') setTimeout(() => finish('Cancelled'), this.playMs / 2);
      else if (this.mode === 'timeout') setTimeout(() => finish('Timeout'), Math.min(TIMING.pendingTimeout, 2500));
      else setTimeout(() => finish('Granted'), this.playMs);
    });
  }

  showInterstitial(point: string): Promise<void> {
    this.hooks.onAdOpen();
    return new Promise((resolve) =>
      setTimeout(() => {
        this.hooks.onAdClose();
        this.log.push({ kind: 'interstitial', placement: point, outcome: 'Shown', t: this.now() });
        resolve();
      }, this.mode === 'fail' ? 200 : this.playMs),
    );
  }
}
