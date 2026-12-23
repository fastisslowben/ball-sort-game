import {
  DLB_RANK_GROUP_RATES,
  DLB_TIER_CONFIG,
  LEADERBOARD_TIERS_ORDER,
  WLB_TIER_FACTORS,
} from '../core/constants';
import { createSeededRng, hashStringToSeed } from '../core/levelGenerator';
import { LeaderboardBot, LeaderboardTier, SaveData } from '../core/types';
import { getLocalDateKey, getLocalWeekKey } from './saveStorage';

const BOT_FIRST_NAMES = [
  'Alex', 'Maya', 'Liam', 'Chloe', 'Noah', 'Aria', 'Lucas', 'Zoe', 'Ethan', 'Mila',
  'Owen', 'Nora', 'Leo', 'Lily', 'Ryan', 'Emma', 'Caleb', 'Ruby', 'Isaac', 'Clara',
  'Henry', 'Grace', 'Jack', 'Ella', 'Theo', 'Hazel', 'Sam', 'Luna', 'Max', 'Ivy',
  'Ben', 'Ada', 'Cole', 'Eva', 'Finn', 'Cora', 'Jude', 'Iris', 'Miles', 'Vera',
  'Hugo', 'Jade', 'Eli', 'Nina', 'Paul', 'Rose', 'Sean', 'Skye', 'Toby', 'Wren',
];

const THIRTY_MIN_MS = 30 * 60 * 1000;
const IDLE_LEAD_LIMIT = 4;
const TOP_BELOW_PROBABILITY = 0.9;

export interface RankedEntry extends LeaderboardBot {
  rank: number;
}

export class LeaderboardSystem {
  public ensureInitialized(save: SaveData, nowMs: number = Date.now()): void {
    const today = getLocalDateKey(nowMs);
    const weekKey = getLocalWeekKey(nowMs);
    const lb = save.leaderboard;

    if (lb.dailyDateKey !== today || lb.dailyBots.length !== 49) {
      lb.dailyDateKey = today;
      lb.dailyScore = 0;
      lb.dailyLastTickMs = nowMs;
      lb.dailyIdleCycles = 0;
      lb.dailyBots = this.generateDailyBots(lb.tier, today);
    }

    if (lb.weeklyKey !== weekKey || lb.weeklyBots.length !== 49) {
      lb.weeklyKey = weekKey;
      lb.weeklyScore = 0;
      lb.weeklySlotIndex = this.computeWeeklySlot(nowMs);
      lb.weeklyBots = this.generateWeeklyBots(lb.tier, weekKey, lb.weeklySlotIndex);
    }
  }

  public generateDailyBots(tier: LeaderboardTier, dateKey: string): LeaderboardBot[] {
    const cfg = DLB_TIER_CONFIG[tier];
    const rng = createSeededRng(hashStringToSeed(`dlb_${tier}_${dateKey}`));
    const bots: LeaderboardBot[] = [];
    let idx = 0;
    for (let group = 1; group <= 5; group++) {
      const count = cfg.counts[group - 1];
      for (let k = 0; k < count; k++) {
        const name = `${BOT_FIRST_NAMES[idx % BOT_FIRST_NAMES.length]}${10 + Math.floor(rng() * 89)}`;
        // Initial gentle baseline score so board looks alive
        const initScore = Math.floor(rng() * (group * 3));
        bots.push({
          id: `dlb_${idx}`,
          name,
          rankGroup: group,
          score: initScore,
        });
        idx++;
      }
    }
    return bots;
  }

  public generateWeeklyBots(
    tier: LeaderboardTier,
    weekKey: string,
    slotIndex: number
  ): LeaderboardBot[] {
    const cfg = WLB_TIER_FACTORS[tier];
    const rng = createSeededRng(hashStringToSeed(`wlb_${tier}_${weekKey}`));
    const progressRatio = Math.max(0.08, Math.min(1, (slotIndex + 1) / 56));
    const bots: LeaderboardBot[] = [];

    for (let i = 0; i < 49; i++) {
      const name = `${BOT_FIRST_NAMES[(i * 7 + 3) % BOT_FIRST_NAMES.length]}_${100 + Math.floor(rng() * 899)}`;
      const baseTarget = 85 * cfg.factor;
      const jitter = 0.7 + rng() * 0.6; // [0.7, 1.3]
      const targetWeekScore = Math.max(
        cfg.minBase * 0.7,
        Math.min(cfg.maxBase * 1.3, baseTarget * jitter)
      );
      bots.push({
        id: `wlb_${i}`,
        name,
        rankGroup: Math.min(5, Math.floor(i / 10) + 1),
        score: Math.round(targetWeekScore * progressRatio),
      });
    }
    return bots;
  }

  public computeWeeklySlot(nowMs: number): number {
    const d = new Date(nowMs);
    const dayOfWeek = (d.getDay() + 6) % 7; // Mon=0..Sun=6
    const slot = dayOfWeek * 8 + Math.floor(d.getHours() / 3);
    return Math.max(0, Math.min(55, slot));
  }

  /**
   * Advance offline bot progression cleanly per 30-min cycle, enforcing
   * idle_lead_limit = 4 and top_below_probability = 0.9.
   */
  public tickOfflineProgression(save: SaveData, nowMs: number = Date.now()): number {
    this.ensureInitialized(save, nowMs);
    const lb = save.leaderboard;
    const elapsed = Math.max(0, nowMs - lb.dailyLastTickMs);
    const cycles = Math.min(24, Math.floor(elapsed / THIRTY_MIN_MS));

    if (cycles > 0) {
      const rng = createSeededRng(hashStringToSeed(`tick_${lb.dailyDateKey}_${lb.dailyLastTickMs}`));
      const cfg = DLB_TIER_CONFIG[lb.tier];

      for (let c = 0; c < cycles; c++) {
        lb.dailyIdleCycles++;
        const idleCapped = lb.dailyIdleCycles > IDLE_LEAD_LIMIT;

        for (let i = 0; i < lb.dailyBots.length; i++) {
          const bot = lb.dailyBots[i];
          const rate = DLB_RANK_GROUP_RATES[Math.max(0, Math.min(4, bot.rankGroup - 1))];
          if (rng() > rate.p) continue;
          const delta = rate.min + Math.floor(rng() * (rate.max - rate.min + 1));

          // Idle lead cap protection: stop bots from pulling far ahead while player is idle
          if (idleCapped && bot.score + delta > lb.dailyScore + cfg.L) {
            continue;
          }
          // Top below probability protection when player is leading
          if (
            lb.dailyScore >= cfg.L &&
            bot.score <= lb.dailyScore &&
            bot.score + delta > lb.dailyScore &&
            rng() < TOP_BELOW_PROBABILITY
          ) {
            bot.score = Math.max(bot.score, lb.dailyScore - 1);
            continue;
          }
          bot.score = Math.min(cfg.LTop * 2, bot.score + delta);
        }
      }
      lb.dailyLastTickMs = nowMs;
    }

    // Weekly slot update
    const nextSlot = this.computeWeeklySlot(nowMs);
    if (nextSlot > lb.weeklySlotIndex) {
      const deltaRatio = (nextSlot - lb.weeklySlotIndex) / 56;
      const cfg = WLB_TIER_FACTORS[lb.tier];
      const rng = createSeededRng(hashStringToSeed(`wtick_${lb.weeklyKey}_${nextSlot}`));
      for (const bot of lb.weeklyBots) {
        const gain = Math.round(85 * cfg.factor * (0.7 + rng() * 0.6) * deltaRatio);
        bot.score += Math.max(0, gain);
      }
      lb.weeklySlotIndex = nextSlot;
    }

    return cycles;
  }

  public recordLevelWin(save: SaveData, starsEarned: number, nowMs: number = Date.now()): void {
    this.ensureInitialized(save, nowMs);
    const lb = save.leaderboard;
    lb.dailyScore += Math.max(4, starsEarned);
    lb.weeklyScore += 1;
    lb.dailyIdleCycles = 0; // player is active
  }

  public getDailyRanking(save: SaveData, nowMs: number = Date.now()): {
    entries: RankedEntry[];
    playerRank: number;
    topRewardTubes: number;
  } {
    this.ensureInitialized(save, nowMs);
    const lb = save.leaderboard;
    const combined: LeaderboardBot[] = [
      ...lb.dailyBots,
      { id: 'player', name: 'You', rankGroup: 0, score: lb.dailyScore, isPlayer: true },
    ];
    combined.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.isPlayer ? -1 : b.isPlayer ? 1 : a.id.localeCompare(b.id);
    });
    const entries: RankedEntry[] = combined.map((b, idx) => ({ ...b, rank: idx + 1 }));
    const playerRank = entries.find((e) => e.isPlayer)?.rank ?? 50;
    return {
      entries,
      playerRank,
      topRewardTubes: DLB_TIER_CONFIG[lb.tier].topRewardTubes,
    };
  }

  public getWeeklyRanking(save: SaveData, nowMs: number = Date.now()): {
    entries: RankedEntry[];
    playerRank: number;
    tier: LeaderboardTier;
    topCoins: number;
    topTubes: number;
  } {
    this.ensureInitialized(save, nowMs);
    const lb = save.leaderboard;
    const combined: LeaderboardBot[] = [
      ...lb.weeklyBots,
      { id: 'player', name: 'You', rankGroup: 0, score: lb.weeklyScore, isPlayer: true },
    ];
    combined.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.isPlayer ? -1 : b.isPlayer ? 1 : a.id.localeCompare(b.id);
    });
    const entries: RankedEntry[] = combined.map((b, idx) => ({ ...b, rank: idx + 1 }));
    const playerRank = entries.find((e) => e.isPlayer)?.rank ?? 50;
    const cfg = WLB_TIER_FACTORS[lb.tier];
    return {
      entries,
      playerRank,
      tier: lb.tier,
      topCoins: cfg.topCoins,
      topTubes: cfg.topTubes,
    };
  }

  public settleDailyReward(save: SaveData, nowMs: number = Date.now()): {
    claimed: boolean;
    tubesAwarded: number;
    rank: number;
  } {
    const ranking = this.getDailyRanking(save, nowMs);
    if (save.leaderboard.dailyClaimedDate === save.leaderboard.dailyDateKey) {
      return { claimed: false, tubesAwarded: 0, rank: ranking.playerRank };
    }
    const tubes =
      ranking.playerRank <= 10
        ? Math.max(1, ranking.topRewardTubes - Math.floor((ranking.playerRank - 1) / 3))
        : 0;
    save.leaderboard.dailyClaimedDate = save.leaderboard.dailyDateKey;
    if (tubes > 0) save.addTubeStock += tubes;
    return { claimed: true, tubesAwarded: tubes, rank: ranking.playerRank };
  }

  public settleWeeklySeason(save: SaveData, nowMs: number = Date.now()): {
    rank: number;
    coinsAwarded: number;
    tubesAwarded: number;
    newTier: LeaderboardTier;
  } {
    const ranking = this.getWeeklyRanking(save, nowMs);
    const tierIdx = LEADERBOARD_TIERS_ORDER.indexOf(save.leaderboard.tier);
    const cfg = WLB_TIER_FACTORS[save.leaderboard.tier];

    let coins = 0;
    let tubes = 0;
    if (ranking.playerRank <= 3) {
      coins = cfg.topCoins;
      tubes = cfg.topTubes;
    } else if (ranking.playerRank <= 10) {
      coins = Math.max(150, cfg.topCoins - 50);
    } else if (ranking.playerRank <= 40) {
      coins = Math.max(100, cfg.topCoins - 100);
    }

    let nextTierIdx = tierIdx;
    if (ranking.playerRank <= 10 && tierIdx < LEADERBOARD_TIERS_ORDER.length - 1) {
      nextTierIdx = tierIdx + 1;
    } else if (ranking.playerRank > 40 && tierIdx > 0) {
      nextTierIdx = tierIdx - 1;
    }

    save.coins += coins;
    save.addTubeStock += tubes;
    save.leaderboard.tier = LEADERBOARD_TIERS_ORDER[nextTierIdx];
    save.leaderboard.weeklyClaimedKey = save.leaderboard.weeklyKey;

    return {
      rank: ranking.playerRank,
      coinsAwarded: coins,
      tubesAwarded: tubes,
      newTier: save.leaderboard.tier,
    };
  }
}
