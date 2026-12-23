import { describe, expect, it } from 'vitest';
import { createSimpleBoard } from '../../src/core/boardState';
import {
  CURRENT_SCHEMA_VERSION,
  FORTUNE_WHEEL_SLICES,
} from '../../src/core/constants';
import { createSeededRng } from '../../src/core/levelGenerator';
import { applyPostProcessors } from '../../src/core/postProcessors';
import {
  isTubeEligibleForShuffle,
  tryPlanShuffle,
} from '../../src/core/shuffleRules';
import { AdditionalModeFlags } from '../../src/core/types';
import { BehavioralFeedbackRules } from '../../src/systems/behavioralFeedback';
import { computeBoardLayout } from '../../src/systems/layoutEngine';
import { LeaderboardSystem } from '../../src/systems/leaderboardSystem';
import {
  evaluateInterstitialEligibility,
  shouldShowBanner,
} from '../../src/systems/monetizationSystem';
import { ProgressionSystem } from '../../src/systems/progressionSystem';
import {
  applyRemoteSettingDefaults,
  claimSessionOnce,
  createDefaultSaveData,
  migrateSaveData,
  setUserSetting,
} from '../../src/systems/saveStorage';

describe('ShuffleRules — Eligibility, Frozen Pinning & Exportable Top', () => {
  it('rejects empty, single-color, completed, locked, and frozen-only tubes', () => {
    const board = createSimpleBoard([[1, 1, 1, 1], [2, 2], [], [1, 2, 3, 2]], 4);
    expect(isTubeEligibleForShuffle(board, 0)).toBe(false); // completed
    expect(isTubeEligibleForShuffle(board, 1)).toBe(false); // single color
    expect(isTubeEligibleForShuffle(board, 2)).toBe(false); // empty
    expect(isTubeEligibleForShuffle(board, 3)).toBe(true);  // multi-color

    board.getTube(3).vineLocks = 1;
    expect(isTubeEligibleForShuffle(board, 3)).toBe(false);
    board.getTube(3).vineLocks = 0;
    board.getTube(3).isCurtainClosed = true;
    expect(isTubeEligibleForShuffle(board, 3)).toBe(false);
  });

  it('pins frozen balls in exact slots and prefers an immediately exportable top color', () => {
    // Tube 0: bottom=3(frozen), 1, 2, top=4. Tube 1 has top=2 with space -> color 2 is exportable!
    const board = createSimpleBoard(
      [
        [3, 1, 2, 4],
        [5, 2],
        [1, 3, 4, 5],
      ],
      4
    );
    board.getTube(0).balls[0].iceLayers = 2; // pin slot 0 (color 3)

    const plan = tryPlanShuffle(board, 0, createSeededRng(42));
    expect(plan).not.toBeNull();
    expect(plan!.exportable).toBe(true);
    // Slot 0 frozen ball stays untouched
    expect(plan!.nextBalls[0].colorId).toBe(3);
    expect(plan!.nextBalls[0].iceLayers).toBe(2);
    // New top ball must be color 2 (immediately exportable to Tube 1!)
    expect(plan!.nextBalls[3].colorId).toBe(2);
  });
});

describe('BehavioralFeedbackRules — 5-Tier Escalating Combo', () => {
  it('escalates Good -> Amazing -> Excellent -> Unbelievable -> Perfect within 3-step window and resets beyond', () => {
    const bf = new BehavioralFeedbackRules(3, true);

    // Pre-completed tube must be excluded
    expect(bf.onTubeCompleted(1, true).triggered).toBe(false);

    expect(bf.onTubeCompleted(2).text).toBe('GOOD!');
    expect(bf.onTubeCompleted(5).text).toBe('AMAZING!');       // delta = 3 <= 3
    expect(bf.onTubeCompleted(7).text).toBe('EXCELLENT!');     // delta = 2 <= 3
    expect(bf.onTubeCompleted(9).text).toBe('UNBELIEVABLE!');  // delta = 2 <= 3
    expect(bf.onTubeCompleted(11).text).toBe('PERFECT!');      // delta = 2 <= 3
    expect(bf.onTubeCompleted(12).text).toBe('PERFECT!');      // capped at tier 5

    // Gap of 4 > 3 resets back to Combo 1 (GOOD!)
    expect(bf.onTubeCompleted(16).text).toBe('GOOD!');
    expect(bf.getCombo()).toBe(1);
  });
});

describe('SaveMigration & userManualOverrides Contract (dev_spec 4.3)', () => {
  it('migrates v1 legacy save (level, wholeTubeState, manual sound) to v3 cleanly', () => {
    const legacyV1 = {
      schemaVersion: 1,
      level: 14,
      coins: 450,
      sound: false,
      wholeTubeState: { replayCount: 2, dailyCount: 1, extraTubes: 1 },
      selectedTheme: 'THEME_LIGHT_MINT',
      unlockedThemes: ['THEME_DEFAULT_V3', 'THEME_LIGHT_MINT'],
    };

    const migrated = migrateSaveData(legacyV1);
    expect(migrated.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(migrated.currentLevel).toBe(14);
    expect(migrated.coins).toBe(450);
    expect(migrated.settings.soundEnabled).toBe(false);
    expect(migrated.userManualOverrides.soundEnabled).toBe(true);
    expect(migrated.difficultyAssist.replayCount).toBe(2);
    expect(migrated.difficultyAssist.inheritedExtraTubes).toBe(1);
    expect(migrated.selectedThemeBg).toBe('THEME_LIGHT_MINT');
  });

  it('never overwrites userManualOverrides when remote config changes default values', () => {
    const save = createDefaultSaveData();
    // User manually turns vibration OFF
    setUserSetting(save, 'vibrationEnabled', false);
    expect(save.userManualOverrides.vibrationEnabled).toBe(true);

    // Remote config pushes vibrationEnabled = true and bgmEnabled = false
    const updated = applyRemoteSettingDefaults(save, {
      vibrationEnabled: true,
      bgmEnabled: false,
    });

    // Manually overridden key stays false; untouched key accepts remote default!
    expect(updated.settings.vibrationEnabled).toBe(false);
    expect(updated.settings.bgmEnabled).toBe(false);
  });

  it('enforces idempotency via claimSessionOnce', () => {
    const save = createDefaultSaveData();
    expect(claimSessionOnce(save, 'sess_1')).toBe(true);
    expect(claimSessionOnce(save, 'sess_1')).toBe(false);
    expect(claimSessionOnce(save, 'sess_2')).toBe(true);
  });
});

describe('IadsConfigV2 & BadsConfig Cooldown Gates (dev_spec 4.2)', () => {
  it('enforces newbie 5-win protection, 60s show_gap_s, 60s rv_offtime, and RemoveAds', () => {
    const save = createDefaultSaveData(1_000_000);
    const t0 = 2_000_000;

    // Wins < 5 -> blocked by newbie_protection
    save.totalWins = 4;
    expect(evaluateInterstitialEligibility(save, 'show_beforenext', t0)).toEqual({
      shouldShow: false,
      reason: 'newbie_protection',
    });

    // Wins >= 5 -> ready!
    save.totalWins = 5;
    expect(evaluateInterstitialEligibility(save, 'show_beforenext', t0)).toEqual({
      shouldShow: true,
      reason: 'ok',
    });

    // After interstitial at t0, +30s is blocked by show_gap_cooldown
    save.lastInterstitialTimeMs = t0;
    expect(evaluateInterstitialEligibility(save, 'show_beforenext', t0 + 30_000)).toEqual({
      shouldShow: false,
      reason: 'show_gap_cooldown',
    });

    // +61s is eligible again
    expect(evaluateInterstitialEligibility(save, 'show_beforenext', t0 + 61_000)).toEqual({
      shouldShow: true,
      reason: 'ok',
    });

    // Rewarded Video at t0 + 50s -> t0 + 80s (30s later) must be blocked by rv_offtime_protection!
    save.lastRewardedVideoTimeMs = t0 + 50_000;
    expect(evaluateInterstitialEligibility(save, 'show_beforenext', t0 + 80_000)).toEqual({
      shouldShow: false,
      reason: 'rv_offtime_protection',
    });

    // RemoveAds permanently disables interstitials & banner
    save.removeAds = true;
    expect(evaluateInterstitialEligibility(save, 'show_beforenext', t0 + 200_000)).toEqual({
      shouldShow: false,
      reason: 'remove_ads',
    });
    expect(shouldShowBanner(save, false)).toBe(false);

    // Banner visible after Lv1 win when not in ResultFlow
    save.removeAds = false;
    save.totalWins = 0;
    expect(shouldShowBanner(save, false)).toBe(false);
    save.totalWins = 1;
    expect(shouldShowBanner(save, false)).toBe(true);
    expect(shouldShowBanner(save, true)).toBe(false);
  });
});

describe('PostProcessors, LayoutEngine, Leaderboards & Wheel Weights', () => {
  it('enforces Question mask top ball ALWAYS visible (dev_spec 2.2)', () => {
    const board = createSimpleBoard(
      [
        [1, 2, 3, 4],
        [4, 3, 2, 1],
        [2, 1, 4, 3],
        [],
        [],
      ],
      4
    );
    applyPostProcessors(
      { levelId: 11, capacity: 4, flags: AdditionalModeFlags.Question },
      board.tubes,
      createSeededRng(77)
    );
    for (const t of board.tubes) {
      if (t.balls.length > 0) {
        expect(t.balls[t.balls.length - 1].isHidden).toBe(false);
      }
    }
    const hiddenCount = board.tubes.flatMap((t) => t.balls).filter((b) => b.isHidden).length;
    expect(hiddenCount).toBeGreaterThan(0);
  });

  it('keeps 15-tube and 14-tube 8-ball extreme boards strictly inside safe bounds across all 3 viewports', () => {
    const viewports: Array<[number, number]> = [
      [360, 640],
      [375, 812],
      [1024, 768],
    ];
    for (const [vw, vh] of viewports) {
      // 15 tubes (8+7, cap=4)
      const lay15 = computeBoardLayout(vw, vh, Array(15).fill(4), true);
      expect(lay15.tubes).toHaveLength(15);
      expect(lay15.effectiveHitWidth).toBeGreaterThanOrEqual(36.8);
      for (const t of lay15.tubes) {
        expect(t.topY - lay15.liftClearance * 0.5).toBeGreaterThanOrEqual(lay15.topBarHeight - 2);
        expect(t.bottomY).toBeLessThanOrEqual(vh - lay15.bottomReserveHeight - lay15.toolbarHeight);
        expect(t.x - t.width / 2).toBeGreaterThanOrEqual(0);
        expect(t.x + t.width / 2).toBeLessThanOrEqual(vw);
      }

      // 14 tubes (7x2, cap=8) extreme tall board
      const lay14x8 = computeBoardLayout(vw, vh, Array(14).fill(8), true);
      expect(lay14x8.tubes).toHaveLength(14);
      expect(lay14x8.effectiveHitWidth).toBeGreaterThanOrEqual(36.8);
      if (vw === 360 && vh === 640) {
        expect(lay14x8.extremeFallbackApplied).toBe(true);
      }
      for (const t of lay14x8.tubes) {
        expect(t.bottomY).toBeLessThanOrEqual(vh - lay14x8.bottomReserveHeight - lay14x8.toolbarHeight);
      }
    }
  });

  it('validates Fortune Wheel exact 100% weight sum & 49-bot DLB/WLB simulation', () => {
    const weightSum = FORTUNE_WHEEL_SLICES.reduce((s, x) => s + x.weight, 0);
    expect(weightSum).toBeCloseTo(100, 6);

    const save = createDefaultSaveData(1_700_000_000_000);
    const lb = new LeaderboardSystem();
    lb.ensureInitialized(save, 1_700_000_000_000);
    expect(save.leaderboard.dailyBots).toHaveLength(49);
    expect(save.leaderboard.weeklyBots).toHaveLength(49);

    const prog = new ProgressionSystem();
    prog.recordDailyCheckIn(save, 1_700_000_000_000);
    expect(save.dailyStreak.currentStreak).toBe(1);
  });
});
