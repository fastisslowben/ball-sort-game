import { describe, expect, it } from 'vitest';
import { createDefaultSave } from '../src/systems/saveStorage';
import { DailyCalendar, FortuneWheel, LevelCoins, SHOP_CATALOG, Streak7, WinStreak, buyWithCoins, unlockState } from '../src/systems/progressionSystem';
import { createDailyBoard, dailyRanking, dailyRewardTubes, simulateDaily, createWeeklyBoard, weeklyReward, ensureWeekly } from '../src/systems/leaderboardSystem';
import { DifficultyAssist } from '../src/systems/difficultyAssist';
import { NoMoveSystem } from '../src/systems/noMoveSystem';
import { computeLayout, rowSplit, slotCenter, hoverCenter } from '../src/systems/layoutEngine';
import { DLB_TIERS, WLB_TIERS, WHEEL, pitchForIndex } from '../src/core/constants';
import { Rng } from '../src/core/rng';

describe('7-day streak with restore', () => {
  it('counts consecutive days and pays 2 tubes on day 7', () => {
    const s = createDefaultSave();
    const t0 = s.items.addTube;
    for (let d = 1; d <= 6; d++) expect(Streak7.checkIn(s, `2026-12-0${d}`).status).toBe('checked');
    const r = Streak7.checkIn(s, '2026-12-07');
    expect(r.status).toBe('reward');
    expect(s.items.addTube).toBe(t0 + 2);
    expect(s.streak7.days).toBe(0);
  });

  it('missing ≤ 2 days inside the 3-day window is restorable via RV; giving up restarts at day 1', () => {
    const s = createDefaultSave();
    Streak7.checkIn(s, '2026-12-01');
    Streak7.checkIn(s, '2026-12-02');
    expect(Streak7.checkIn(s, '2026-12-04').status).toBe('restorable');
    expect(Streak7.checkIn(s, '2026-12-04', true)).toMatchObject({ status: 'checked', days: 3 });
    const g = createDefaultSave();
    Streak7.checkIn(g, '2026-12-01');
    Streak7.checkIn(g, '2026-12-03');
    expect(Streak7.giveUp(g, '2026-12-03').days).toBe(1);
  });

  it('a long gap resets without a restore offer', () => {
    const s = createDefaultSave();
    Streak7.checkIn(s, '2026-12-01');
    expect(Streak7.checkIn(s, '2026-12-09')).toMatchObject({ status: 'reset', days: 1 });
  });

  it('same day check-in is idempotent', () => {
    const s = createDefaultSave();
    Streak7.checkIn(s, '2026-12-01');
    expect(Streak7.checkIn(s, '2026-12-01').status).toBe('already');
  });
});

describe('Win streak chest', () => {
  it('3 wins arm the magnet, consumed at the next level start; >4 net steps restart warns', () => {
    const s = createDefaultSave();
    WinStreak.onWin(s);
    expect(WinStreak.needsRestartWarning(s, 5)).toBe(true);
    expect(WinStreak.needsRestartWarning(s, 4)).toBe(false);
    WinStreak.onWin(s);
    WinStreak.onWin(s);
    expect(s.winStreak.magnetArmed).toBe(true);
    expect(WinStreak.skipSuppressed(s)).toBe(true);
    expect(WinStreak.consumeMagnet(s)).toBe(true);
    expect(WinStreak.consumeMagnet(s)).toBe(false);
  });
});

describe('Daily calendar, wheel, level coins, shop', () => {
  it('calendar milestones 7/14/21/full pay once', () => {
    const s = createDefaultSave();
    const c0 = s.coins;
    for (let d = 1; d <= 7; d++) DailyCalendar.complete(s, `2026-02-0${d}`);
    expect(s.dailyChallenge.claimedMilestones).toEqual(['2026-02:7']);
    for (let d = 8; d <= 28; d++) DailyCalendar.complete(s, `2026-02-${String(d).padStart(2, '0')}`);
    expect(s.dailyChallenge.claimedMilestones).toEqual(['2026-02:7', '2026-02:14', '2026-02:21', '2026-02:full']);
    expect(s.coins).toBe(c0 + 100 * 3 + 500);
  });

  it('wheel weights sum to 100 and the empirical distribution follows them', () => {
    expect(FortuneWheel.totalWeight()).toBe(100);
    const rng = new Rng(9);
    const hits = new Array(8).fill(0);
    for (let i = 0; i < 40000; i++) hits[FortuneWheel.pick(rng)]++;
    WHEEL.weights.forEach((w, i) => expect(Math.abs(hits[i] / 400 - w)).toBeLessThan(1.2));
  });

  it('level coin chest fills every 4 or 6 wins after Lv3', () => {
    const s = createDefaultSave();
    s.mainWins = 5;
    expect([1, 2, 3].map(() => LevelCoins.onWin(s))).toEqual([null, null, null]);
    expect(LevelCoins.onWin(s)).toBeGreaterThan(0);
    expect(s.levelCoins.target).toBe(6);
  });

  it('catalog has exactly 16 tubes / 20 balls / 37 themes / 3 effects with all 3 unlock types', () => {
    const count = (c: string) => SHOP_CATALOG.filter((i) => i.category === c).length;
    expect([count('tube'), count('ball'), count('theme'), count('effect')]).toEqual([16, 20, 37, 3]);
    const s = createDefaultSave();
    const coinItem = SHOP_CATALOG.find((i) => i.id === 'TUBE_11')!;
    expect(unlockState(s, coinItem)).toEqual({ state: 'buy', price: 600 });
    s.coins = 599;
    expect(buyWithCoins(s, coinItem)).toBe(false);
    s.coins = 600;
    expect(buyWithCoins(s, coinItem)).toBe(true);
    expect(unlockState(s, SHOP_CATALOG.find((i) => i.id === 'THEME_19')!)).toEqual({ state: 'locked', level: 20 });
    expect(unlockState(s, SHOP_CATALOG.find((i) => i.id === 'TUBE_15')!)).toEqual({ state: 'ad' });
  });
});

describe('Leaderboards (offline robots)', () => {
  it('each DLB tier has 49 bots matching the R1..R5 distribution', () => {
    DLB_TIERS.forEach((t, i) => {
      const b = createDailyBoard(i, '2026-12-24', 0);
      expect(b.bots).toHaveLength(49);
      for (let r = 1; r <= 5; r++) expect(b.bots.filter((x) => x.ability === r).length).toBe(t.dist[r - 1]);
      expect(b.bots.filter((x) => x.chaser).length).toBe(t.chase_count);
    });
  });

  it('30-min periods advance bots, capped by L / L_top', () => {
    const b = createDailyBoard(5, '2026-12-24', 0);
    b.lastPlayerActiveTs = 0;
    b.playerScore = 1000; // keep the idle guard from freezing bots
    expect(simulateDaily(b, 29 * 60000)).toBe(0);
    simulateDaily(b, 48 * 30 * 60000);
    const T = DLB_TIERS[5];
    for (const bot of b.bots) expect(bot.score).toBeLessThanOrEqual(bot.chaser ? T.L_top : T.L);
    expect(b.bots.some((x) => x.score > 0)).toBe(true);
  });

  it('idle_lead_limit: bots already ahead stop pulling away from an idle player', () => {
    const b = createDailyBoard(5, '2026-12-24', 0);
    b.bots.forEach((x) => (x.score = 10));
    b.playerScore = 5;
    b.lastSimTs = 10 * 30 * 60000;
    b.lastPlayerActiveTs = 0; // already idle for > idle_lead_limit periods
    simulateDaily(b, 30 * 30 * 60000);
    expect(b.bots.every((x) => x.score === 10)).toBe(true);
  });

  it('ranking includes the player and top-10 rewards are 1–8 tubes', () => {
    const b = createDailyBoard(0, '2026-12-24', 0);
    expect(dailyRanking(b)).toHaveLength(50);
    expect(dailyRewardTubes(1)).toBe(8);
    expect(dailyRewardTubes(10)).toBe(1);
    expect(dailyRewardTubes(11)).toBe(0);
  });

  it('WLB targets fall inside each tier range; rewards per rank band', () => {
    WLB_TIERS.forEach((t, i) => {
      const w = createWeeklyBoard(i, 'W2026-12-21');
      for (const bot of w.bots) {
        expect(bot.target).toBeGreaterThanOrEqual(t.range[0]);
        expect(bot.target).toBeLessThanOrEqual(t.range[1]);
      }
    });
    expect(weeklyReward(1)).toEqual({ coins: 450, tubes: 8 });
    expect(weeklyReward(4).coins).toBe(400);
    expect(weeklyReward(10).coins).toBe(150);
    expect(weeklyReward(11).coins).toBe(350);
    expect(weeklyReward(40).coins).toBe(100);
  });

  it('week roll-over settles, promotes a top-10 finisher, Bronze never demotes', () => {
    const s = createDefaultSave();
    const monday = new Date(2026, 11, 21, 10).getTime();
    ensureWeekly(s, monday).playerWins = 999;
    const next = ensureWeekly(s, monday + 7 * 86400000);
    expect(next.tierIndex).toBe(1);
    expect(next.pendingReward?.rank).toBe(1);
    const z = createDefaultSave();
    ensureWeekly(z, monday);
    expect(ensureWeekly(z, monday + 7 * 86400000).tierIndex).toBe(0);
  });
});

describe('Difficulty assist and NoMove escalation', () => {
  it('replays only count with ≥5 moves; StrategyTube then cooldown 300 s and daily cap 1', () => {
    const s = createDefaultSave();
    const t = new Date(2026, 11, 24, 12).getTime();
    DifficultyAssist.onRestart(s, 2);
    expect(s.difficultyAssistState.replayCount).toBe(0);
    DifficultyAssist.onRestart(s, 6);
    DifficultyAssist.onRestart(s, 6);
    expect(DifficultyAssist.evaluate(s, 'N:40', t)).toEqual({ kind: 'tube' });
    DifficultyAssist.markTriggered(s, 'N:40', t, 'tube');
    DifficultyAssist.onRestart(s, 6);
    DifficultyAssist.onRestart(s, 6);
    expect(DifficultyAssist.evaluate(s, 'N:41', t + 100 * 1000)).toBeNull(); // cooldown
    expect(DifficultyAssist.evaluate(s, 'N:41', t + 400 * 1000)).toBeNull(); // daily cap
    expect(DifficultyAssist.resolveCanAddMoreTube(1)).toBe(true);
    expect(DifficultyAssist.resolveCanAddMoreTube(2)).toBe(false);
  });

  it('BudgetExceeded never triggers; zero-moves immediate; exhausted waits 1000 ms; 2 taps → fullscreen', () => {
    expect(NoMoveSystem.decide('BudgetExceeded').trigger).toBe(false);
    expect(NoMoveSystem.decide('ZeroLegalMoves')).toEqual({ trigger: true, delayMs: 0 });
    expect(NoMoveSystem.decide('ExhaustedUnsolvable')).toEqual({ trigger: true, delayMs: 1000 });
    expect(NoMoveSystem.recommend(true, true, true)).toBe('addTube');
    expect(NoMoveSystem.recommend(false, true, true)).toBe('shuffle');
    const n = new NoMoveSystem();
    n.enter('addTube');
    expect(n.onIneffectiveTap()).toBe('tip');
    expect(n.onIneffectiveTap()).toBe('fullscreen');
    n.clear();
    expect(n.stage).toBe('none');
  });
});

describe('Layout engine — three viewports (design spec §2.5)', () => {
  it('row split: ≤6 single row, else ceil/floor', () => {
    expect([2, 6, 7, 14, 15].map(rowSplit)).toEqual([[2], [6], [4, 3], [7, 7], [8, 7]]);
  });

  it('360 × 640, 15 tubes cap 4: D ≈ 28.9, tube 35.8 × 130.3, gap 6.4, hit 42.2', () => {
    const w = 360 * 0.92;
    const L = computeLayout(15, 4, { x: (360 - w) / 2, y: 70, w, h: 420 }, 64);
    expect(L.D).toBeCloseTo(28.9, 0);
    expect(L.tubeW).toBeCloseTo(35.8, 0);
    expect(L.tubeH).toBeCloseTo(130.3, 0);
    expect(L.gap).toBeCloseTo(6.4, 0);
    expect(L.pitch).toBeCloseTo(42.2, 0);
  });

  it('360 × 640 cap 8 extreme uses the 464.7 px compact height → D ≈ 23.4', () => {
    const L = computeLayout(14, 8, { x: 14.4, y: 60, w: 331.2, h: 464.7 }, 64, true);
    expect(L.D).toBeCloseTo(23.4, 0);
  });

  it('tubes never overlap, lifted ball keeps ≥ 0.25 D clearance under an upper row', () => {
    const L = computeLayout(15, 4, { x: 0, y: 0, w: 345, h: 520 }, 64);
    const top = L.tubes[0];
    const bottomRowFirst = L.tubes[8];
    const lifted = hoverCenter(L, 8).y - L.D / 2;
    expect(lifted - (top.y + top.h)).toBeGreaterThanOrEqual(0.25 * L.D - 1e-6);
    expect(slotCenter(L, 0, 0).y).toBeLessThan(top.y + top.h);
    expect(bottomRowFirst.y).toBeGreaterThan(top.y + top.h);
  });

  it('pitch rising ladder 1 + min(i,7)·0.045 caps at 1.315', () => {
    expect(pitchForIndex(0)).toBe(1);
    expect(pitchForIndex(7)).toBeCloseTo(1.315, 5);
    expect(pitchForIndex(20)).toBeCloseTo(1.315, 5);
  });
});
