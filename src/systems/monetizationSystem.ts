import { DEFAULT_BADS_CONFIG, DEFAULT_IADS_CONFIG } from '../core/constants';
import { BadsConfig, IadsConfigV2, MockAdBehavior, SaveData } from '../core/types';

export type InterstitialPlacement = 'show_beforenext' | 'game_new' | 'game_replay';

export type RewardedPlacement =
  | 'undo_refill'
  | 'add_tube'
  | 'shuffle'
  | 'skip_level'
  | 'skin_unlock'
  | 'daily_backfill'
  | 'streak_restore'
  | 'wheel_spin'
  | 'coins_double';

export interface InterstitialEvalResult {
  shouldShow: boolean;
  reason:
    | 'ok'
    | 'remove_ads'
    | 'placement_disabled'
    | 'newbie_protection'
    | 'show_gap_cooldown'
    | 'rv_offtime_protection'
    | 'win_gap_not_met';
}

export interface AdPlaybackResult {
  granted: boolean;
  status: 'completed' | 'cancelled' | 'failed';
}

/**
 * Pure IadsConfigV2 3-gate cooldown evaluator (ball_sort_design_spec.md 7.2 & dev_spec 4.2)
 */
export function evaluateInterstitialEligibility(
  save: Pick<
    SaveData,
    | 'removeAds'
    | 'totalWins'
    | 'lastInterstitialTimeMs'
    | 'lastRewardedVideoTimeMs'
    | 'winsSinceLastInterstitial'
  >,
  placement: InterstitialPlacement,
  nowMs: number,
  config: IadsConfigV2 = DEFAULT_IADS_CONFIG
): InterstitialEvalResult {
  if (save.removeAds) {
    return { shouldShow: false, reason: 'remove_ads' };
  }

  if (placement === 'show_beforenext' && !config.showBeforeNext) {
    return { shouldShow: false, reason: 'placement_disabled' };
  }
  if (placement === 'game_new' && !config.gameNew) {
    return { shouldShow: false, reason: 'placement_disabled' };
  }
  if (placement === 'game_replay' && !config.gameReplay) {
    return { shouldShow: false, reason: 'placement_disabled' };
  }

  // Gate 1: Newbie protection (default < 5 wins)
  if (save.totalWins < config.winCount) {
    return { shouldShow: false, reason: 'newbie_protection' };
  }

  // Gate 2: Interstitial gap cooldown (default 60s)
  if (
    save.lastInterstitialTimeMs > 0 &&
    nowMs - save.lastInterstitialTimeMs < config.showGapS * 1000
  ) {
    return { shouldShow: false, reason: 'show_gap_cooldown' };
  }

  // Gate 3: Rewarded Video off-time protection (default 60s)
  if (
    save.lastRewardedVideoTimeMs > 0 &&
    nowMs - save.lastRewardedVideoTimeMs < config.rvOfftime * 1000
  ) {
    return { shouldShow: false, reason: 'rv_offtime_protection' };
  }

  // Optional win_gap check
  if (config.winGap > 0 && save.winsSinceLastInterstitial < config.winGap) {
    return { shouldShow: false, reason: 'win_gap_not_met' };
  }

  return { shouldShow: true, reason: 'ok' };
}

export function shouldShowBanner(
  save: Pick<SaveData, 'removeAds' | 'totalWins'>,
  inResultFlow: boolean,
  config: BadsConfig = DEFAULT_BADS_CONFIG
): boolean {
  if (save.removeAds) return false;
  if (inResultFlow) return false;
  if (save.totalWins < config.winCount) return false;
  return true;
}

export interface AdPresenterCallbacks {
  onAdStart: (kind: 'interstitial' | 'rewarded', placement: string, durationMs: number) => void;
  onAdEnd: (kind: 'interstitial' | 'rewarded', result: AdPlaybackResult) => void;
}

export class MonetizationSystem {
  public iadsConfig: IadsConfigV2 = { ...DEFAULT_IADS_CONFIG };
  public badsConfig: BadsConfig = { ...DEFAULT_BADS_CONFIG };
  public mockBehavior: MockAdBehavior = 'success';
  public mockDurationMs = 900;
  public isAdPending = false;
  public inResultFlow = false;

  private callbacks?: AdPresenterCallbacks;

  constructor(callbacks?: AdPresenterCallbacks) {
    this.callbacks = callbacks;
  }

  public setCallbacks(cb: AdPresenterCallbacks): void {
    this.callbacks = cb;
  }

  public beginResultFlowBannerSuppression(): void {
    this.inResultFlow = true;
  }

  public endResultFlowBannerSuppression(): void {
    this.inResultFlow = false;
  }

  public isBannerVisible(save: SaveData): boolean {
    return shouldShowBanner(save, this.inResultFlow, this.badsConfig);
  }

  public checkInterstitial(
    save: SaveData,
    placement: InterstitialPlacement,
    nowMs: number = Date.now()
  ): InterstitialEvalResult {
    return evaluateInterstitialEligibility(save, placement, nowMs, this.iadsConfig);
  }

  public async tryShowInterstitial(
    save: SaveData,
    placement: InterstitialPlacement,
    nowMs: number = Date.now()
  ): Promise<{ shown: boolean; reason: InterstitialEvalResult['reason'] }> {
    const evalRes = this.checkInterstitial(save, placement, nowMs);
    if (!evalRes.shouldShow || this.isAdPending) {
      return { shown: false, reason: evalRes.reason };
    }

    this.isAdPending = true;
    const dur = Math.max(250, this.mockDurationMs);
    this.callbacks?.onAdStart('interstitial', placement, dur);

    await new Promise((r) => setTimeout(r, dur));

    const result: AdPlaybackResult = { granted: true, status: 'completed' };
    save.lastInterstitialTimeMs = Date.now();
    save.winsSinceLastInterstitial = 0;
    this.isAdPending = false;
    this.callbacks?.onAdEnd('interstitial', result);
    return { shown: true, reason: 'ok' };
  }

  public async showRewardedVideo(
    save: SaveData,
    placement: RewardedPlacement
  ): Promise<AdPlaybackResult> {
    if (this.isAdPending) {
      return { granted: false, status: 'cancelled' };
    }
    this.isAdPending = true;
    const dur = this.mockBehavior === 'fail' ? 250 : Math.max(300, this.mockDurationMs);
    this.callbacks?.onAdStart('rewarded', placement, dur);

    await new Promise((r) => setTimeout(r, dur));

    let result: AdPlaybackResult;
    if (this.mockBehavior === 'success') {
      result = { granted: true, status: 'completed' };
      // Only completed rewarded video activates rv_offtime protection (dev_spec 4.1)
      save.lastRewardedVideoTimeMs = Date.now();
    } else if (this.mockBehavior === 'cancel') {
      result = { granted: false, status: 'cancelled' };
    } else {
      result = { granted: false, status: 'failed' };
    }

    this.isAdPending = false;
    this.callbacks?.onAdEnd('rewarded', result);
    return result;
  }
}
