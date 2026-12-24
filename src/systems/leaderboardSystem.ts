// Offline leaderboards: Daily (DLB, 5 ability bots × 6 tiers, 30-min periods) and
// Weekly (WLB, 56 three-hour slots) robot simulation (dev spec §3.3).
import { DLB_ABILITY, DLB_CFG, DLB_TIERS, WLB_CFG, WLB_TIERS } from '../core/constants';
import { Rng, dateKey, hashString, weekKey } from '../core/rng';
import type { DailyLeaderboardState, DlbBot, SaveDataV3, WeeklyLeaderboardState } from '../core/types';

const BOT_NAMES = [
  'Mika', 'Jules', 'Noor', 'Ravi', 'Lena', 'Otto', 'Iris', 'Kai', 'Zoe', 'Theo', 'Ana', 'Finn', 'Maya', 'Leo', 'Nia', 'Ezra',
  'Ivy', 'Omar', 'Sana', 'Hugo', 'Elsa', 'Remy', 'Tara', 'Bodhi', 'Lux', 'Cleo', 'Dax', 'Wren', 'Juno', 'Milo', 'Aria', 'Nico',
  'Yara', 'Bea', 'Cyrus', 'Ida', 'Pax', 'Rosa', 'Sol', 'Vito', 'Esme', 'Arlo', 'Lumi', 'Kenji', 'Pia', 'Tomas', 'Uma', 'Vera', 'Wade',
];

export const PLAYER_NAME = 'You';

export function createDailyBoard(tierIndex: number, dk: string, now: number): DailyLeaderboardState {
  const tier = DLB_TIERS[tierIndex];
  const rng = new Rng(hashString(`dlb:${dk}:${tierIndex}`));
  const bots: DlbBot[] = [];
  let n = 0;
  tier.dist.forEach((count, ability) => {
    for (let k = 0; k < count; k++) bots.push({ name: BOT_NAMES[n++ % BOT_NAMES.length], ability: ability + 1, score: 0, chaser: false });
  });
  // the strongest `chase_count` bots form the chase group
  const sorted = bots.map((b, i) => ({ b, i })).sort((a, z) => z.b.ability - a.b.ability || a.i - z.i);
  for (let k = 0; k < tier.chase_count; k++) sorted[k].b.chaser = true;
  rng.shuffle(bots);
  return { dateKey: dk, tierIndex, playerScore: 0, bots, lastSimTs: now, lastPlayerActiveTs: now, claimed: false };
}

/**
 * Advance all bots by the number of whole 30-minute periods since lastSimTs.
 * Protections: idle_lead_limit (stop pulling away from an idle player),
 * top_below_probability (chasers hover just below a leading player), and the
 * tier baselines L (regular cap) / L_top (chaser cap).
 */
export function simulateDaily(st: DailyLeaderboardState, now: number): number {
  const periodMs = DLB_CFG.periodMinutes * 60000;
  const periods = Math.floor((now - st.lastSimTs) / periodMs);
  if (periods <= 0) return 0;
  const tier = DLB_TIERS[st.tierIndex];
  const rng = new Rng(hashString(`${st.dateKey}:${st.lastSimTs}:${periods}`));
  for (let p = 0; p < periods; p++) {
    const periodTs = st.lastSimTs + (p + 1) * periodMs;
    const idlePeriods = Math.floor((periodTs - st.lastPlayerActiveTs) / periodMs);
    for (const b of st.bots) {
      const ab = DLB_ABILITY[b.ability - 1];
      const cap = b.chaser ? tier.L_top : tier.L;
      if (idlePeriods > DLB_CFG.idle_lead_limit && b.score >= st.playerScore) continue;
      if (!rng.chance(ab.p)) continue;
      let next = Math.min(cap, b.score + rng.int(ab.min, ab.max));
      if (b.chaser && st.playerScore > 0 && next >= st.playerScore && rng.chance(DLB_CFG.top_below_probability)) {
        next = Math.max(b.score, st.playerScore - rng.int(1, 3));
      }
      b.score = next;
    }
  }
  st.lastSimTs += periods * periodMs;
  return periods;
}

export function dailyRanking(st: DailyLeaderboardState): Array<{ name: string; score: number; player: boolean }> {
  const rows = st.bots.map((b) => ({ name: b.name, score: b.score, player: false }));
  rows.push({ name: PLAYER_NAME, score: st.playerScore, player: true });
  // player wins ties (feels fair and stable)
  return rows.sort((a, b) => b.score - a.score || (a.player ? -1 : b.player ? 1 : 0));
}

export function dailyRewardTubes(rank: number): number {
  if (rank < 1 || rank > 10) return 0;
  return Math.max(1, 9 - rank); // 1st: 8 tubes … 10th: 1 tube
}

export function ensureDaily(save: SaveDataV3, now: number): DailyLeaderboardState {
  const dk = dateKey(now);
  if (!save.dlb || save.dlb.dateKey !== dk) {
    const prevTier = save.dlb?.tierIndex ?? 0;
    // bots have been playing since local midnight; the player is active from now on
    const midnight = new Date(now);
    midnight.setHours(0, 0, 0, 0);
    save.dlb = createDailyBoard(prevTier, dk, midnight.getTime());
    save.dlb.lastPlayerActiveTs = now;
  }
  simulateDaily(save.dlb, now);
  return save.dlb;
}

export function addDailyScore(save: SaveDataV3, points: number, now: number): void {
  const st = ensureDaily(save, now);
  st.playerScore += points;
  st.lastPlayerActiveTs = now;
}

// ---------------------------------------------------------------------------
// Weekly league
// ---------------------------------------------------------------------------
export function createWeeklyBoard(tierIndex: number, wk: string): WeeklyLeaderboardState {
  const t = WLB_TIERS[tierIndex];
  const rng = new Rng(hashString(`wlb:${wk}:${tierIndex}`));
  const bots = Array.from({ length: DLB_CFG.groupBots }, (_, i) => {
    const raw = WLB_CFG.baseWins * t.coef * rng.range(WLB_CFG.randMin, WLB_CFG.randMax);
    return { name: BOT_NAMES[(i * 7) % BOT_NAMES.length], target: clamp(raw, t.range[0], t.range[1]) };
  });
  return { weekKey: wk, tierIndex, playerWins: 0, bots, lastSettledWeek: null, pendingReward: null };
}

/** 0..56 refresh slot index inside the week (every 3 hours) */
export function weeklySlot(now: number): number {
  const d = new Date(now);
  const dayIdx = (d.getDay() + 6) % 7;
  const h = dayIdx * 24 + d.getHours();
  return Math.min(WLB_CFG.slots, Math.floor(h / WLB_CFG.slotHours) + 1);
}

export function weeklyBotScore(target: number, slot: number, name: string, wk: string): number {
  if (slot <= 0) return 0;
  const jitter = new Rng(hashString(`${wk}:${name}:${slot}`)).range(0.92, 1.05);
  return Math.min(target, Math.floor((target * slot * jitter) / WLB_CFG.slots));
}

export function weeklyRanking(st: WeeklyLeaderboardState, now: number): Array<{ name: string; score: number; player: boolean }> {
  const slot = st.weekKey === weekKey(now) ? weeklySlot(now) : WLB_CFG.slots;
  const rows = st.bots.map((b) => ({ name: b.name, score: weeklyBotScore(b.target, slot, b.name, st.weekKey), player: false }));
  rows.push({ name: PLAYER_NAME, score: st.playerWins, player: true });
  return rows.sort((a, b) => b.score - a.score || (a.player ? -1 : b.player ? 1 : 0));
}

export function weeklyReward(rank: number): { coins: number; tubes: number } {
  if (rank <= 3) return { coins: [450, 300, 200][rank - 1], tubes: [8, 4, 1][rank - 1] };
  if (rank <= 10) return { coins: Math.round(400 - ((rank - 4) / 6) * 250), tubes: 0 };
  if (rank <= 40) return { coins: Math.round(350 - ((rank - 11) / 29) * 250), tubes: 0 };
  return { coins: 0, tubes: 0 };
}

/** roll the week: settle the previous week (promote top 10 / demote bottom 10, Bronze never demotes) */
export function ensureWeekly(save: SaveDataV3, now: number): WeeklyLeaderboardState {
  const wk = weekKey(now);
  if (!save.wlb) save.wlb = createWeeklyBoard(0, wk);
  if (save.wlb.weekKey !== wk) {
    const old = save.wlb;
    const rows = weeklyRanking(old, now);
    const rank = rows.findIndex((r) => r.player) + 1;
    const reward = weeklyReward(rank);
    let tierChange = 0;
    if (rank <= WLB_CFG.promote && old.tierIndex < WLB_TIERS.length - 1) tierChange = 1;
    else if (rank > rows.length - WLB_CFG.demote && old.tierIndex > 0) tierChange = -1;
    save.wlb = createWeeklyBoard(old.tierIndex + tierChange, wk);
    save.wlb.lastSettledWeek = old.weekKey;
    save.wlb.pendingReward = { rank, coins: reward.coins, tubes: reward.tubes, tierChange };
  }
  return save.wlb;
}

function clamp(v: number, a: number, b: number) {
  return Math.max(a, Math.min(b, v));
}
