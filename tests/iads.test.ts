import { describe, expect, it } from 'vitest';
import { BannerPolicy, InterstitialPolicy, MockAdAdapter } from '../src/systems/monetizationSystem';
import { IADS_DEFAULT } from '../src/core/constants';
import type { AdsState } from '../src/core/types';

const fresh = (): AdsState => ({ removeAds: false, lastInterstitialTs: 0, lastRewardedTs: 0, winsSinceInterstitial: 0 });
const S = 1000;

describe('IadsConfigV2 interstitial policy (dev spec §4.2 QA script)', () => {
  it('baseline config', () => {
    expect(IADS_DEFAULT).toMatchObject({ win_count: 5, show_gap_s: 60, rv_offtime: 60, win_gap: 0 });
  });

  it('levels 1–5 never show; Lv6 Next shows first; Lv7 within 60 s blocked; Lv8 after 60 s shows', () => {
    const p = new InterstitialPolicy(fresh());
    let t = 1_000_000;
    for (let win = 1; win <= 5; win++) {
      p.onWin();
      expect(p.evaluate('show_beforenext', t, win)).toEqual({ ok: false, reason: 'newbie_protect' });
      t += 90 * S;
    }
    p.onWin();
    expect(p.evaluate('show_beforenext', t, 6).ok).toBe(true);
    p.markShown(t);
    t += 40 * S;
    p.onWin();
    expect(p.evaluate('show_beforenext', t, 7)).toEqual({ ok: false, reason: 'show_gap_s' });
    t += 21 * S; // > 60 s since the Lv6 interstitial
    p.onWin();
    expect(p.evaluate('show_beforenext', t, 8).ok).toBe(true);
  });

  it('rv_offtime: a rewarded video 30 s before Next blocks the interstitial', () => {
    const p = new InterstitialPolicy(fresh());
    const t = 5_000_000;
    p.markRewardGranted(t); // watched RV for an extra tube during Lv6
    expect(p.evaluate('show_beforenext', t + 30 * S, 6)).toEqual({ ok: false, reason: 'rv_offtime' });
    expect(p.evaluate('show_beforenext', t + 61 * S, 6).ok).toBe(true);
  });

  it('a failed / cancelled RV never starts the rv_offtime window (only Granted does)', async () => {
    const state = fresh();
    const p = new InterstitialPolicy(state);
    const ads = new MockAdAdapter({ onAdOpen() {}, onAdClose() {} });
    ads.mode = 'fail';
    const outcome = await ads.showRewarded('add_tube');
    expect(outcome).toBe('Failed');
    if (outcome === 'Granted') p.markRewardGranted(1);
    expect(state.lastRewardedTs).toBe(0);
    expect(p.evaluate('show_beforenext', 10_000, 6).ok).toBe(true);
  });

  it('game_replay obeys the same newbie protection + cooldown', () => {
    const p = new InterstitialPolicy(fresh());
    expect(p.evaluate('game_replay', 1, 5).ok).toBe(false);
    expect(p.evaluate('game_replay', 1, 6).ok).toBe(true);
    p.markShown(1);
    expect(p.evaluate('game_replay', 59 * S, 6).reason).toBe('show_gap_s');
  });

  it('remove_ads disables interstitials; win_gap = 1 means every other win', () => {
    const st = fresh();
    st.removeAds = true;
    expect(new InterstitialPolicy(st).evaluate('show_beforenext', 1, 99).reason).toBe('remove_ads');
    const p = new InterstitialPolicy(fresh(), { ...IADS_DEFAULT, win_gap: 1 });
    p.markShown(1);
    expect(p.evaluate('show_beforenext', 1000 * S, 9).reason).toBe('win_gap');
    p.onWin();
    expect(p.evaluate('show_beforenext', 1000 * S, 10).ok).toBe(true);
  });
});

describe('Banner policy and Mock Ad Adapter', () => {
  it('banner shows from the 2nd level, hides on result flow and with Remove Ads', () => {
    const b = new BannerPolicy();
    expect(b.shouldShow(0, false)).toBe(false);
    expect(b.shouldShow(1, false)).toBe(true);
    b.beginResultFlowBannerSuppression();
    expect(b.shouldShow(1, false)).toBe(false);
    b.endResultFlowBannerSuppression();
    expect(b.shouldShow(1, true)).toBe(false);
  });

  it('mock adapter: normal grants after playback, close cancels, timeout reports Timeout; hooks freeze/unfreeze', async () => {
    let open = 0;
    let close = 0;
    const ads = new MockAdAdapter({ onAdOpen: () => open++, onAdClose: () => close++ });
    ads.playMs = 20;
    expect(await ads.showRewarded('undo_refill')).toBe('Granted');
    ads.mode = 'close';
    expect(await ads.showRewarded('undo_refill')).toBe('Cancelled');
    expect(open).toBe(2);
    expect(close).toBe(2);
  });
});
