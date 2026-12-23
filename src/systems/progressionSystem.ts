import {
  BALL_SKINS,
  FORTUNE_WHEEL_SLICES,
  GAMEPLAY_LIMITS,
  THEME_BACKGROUNDS,
  TUBE_SKINS,
} from '../core/constants';
import { FortuneWheelSlice, FullTubeEffectId, SaveData } from '../core/types';
import { getLocalDateKey } from './saveStorage';

function daysBetween(dateA: string, dateB: string): number {
  const a = new Date(`${dateA}T00:00:00Z`).getTime();
  const b = new Date(`${dateB}T00:00:00Z`).getTime();
  return Math.round((b - a) / 86400000);
}

export class ProgressionSystem {
  /**
   * Evaluate Daily Streak status on app start or date change (design_spec 4.4(3)).
   */
  public refreshDailyStreakStatus(save: SaveData, nowMs: number = Date.now()): void {
    const today = getLocalDateKey(nowMs);
    const ds = save.dailyStreak;
    if (!ds.lastClaimDate) {
      ds.missedDays = 0;
      ds.canRestore = false;
      return;
    }
    const diff = daysBetween(ds.lastClaimDate, today);
    if (diff <= 1) {
      ds.missedDays = 0;
      ds.canRestore = false;
    } else {
      const missed = diff - 1;
      ds.missedDays = missed;
      if (
        missed <= GAMEPLAY_LIMITS.DAILY_STREAK_MAX_MISS_DAYS &&
        diff <= GAMEPLAY_LIMITS.DAILY_STREAK_RESTORE_WINDOW_DAYS &&
        ds.currentStreak > 0
      ) {
        ds.canRestore = true;
      } else {
        // Past restore window -> reset streak
        ds.currentStreak = 0;
        ds.canRestore = false;
      }
    }
  }

  /**
   * Check in for today after completing any level.
   */
  public recordDailyCheckIn(save: SaveData, nowMs: number = Date.now()): {
    checkedInToday: boolean;
    chestUnlocked: boolean;
  } {
    this.refreshDailyStreakStatus(save, nowMs);
    const today = getLocalDateKey(nowMs);
    const ds = save.dailyStreak;
    if (ds.lastClaimDate === today) {
      return { checkedInToday: false, chestUnlocked: false };
    }
    if (ds.canRestore) {
      // Wait for user to explicitly restore or abandon
      return { checkedInToday: false, chestUnlocked: false };
    }
    ds.currentStreak = (ds.currentStreak % GAMEPLAY_LIMITS.DAILY_STREAK_CYCLE_DAYS) + 1;
    ds.lastClaimDate = today;
    ds.totalCompletedDays++;
    ds.missedDays = 0;
    if (ds.currentStreak === GAMEPLAY_LIMITS.DAILY_STREAK_CYCLE_DAYS) {
      ds.chestReady = true;
      return { checkedInToday: true, chestUnlocked: true };
    }
    return { checkedInToday: true, chestUnlocked: false };
  }

  public restoreDailyStreakViaAd(save: SaveData, nowMs: number = Date.now()): boolean {
    const ds = save.dailyStreak;
    if (!ds.canRestore) return false;
    ds.canRestore = false;
    ds.missedDays = 0;
    ds.lastClaimDate = getLocalDateKey(nowMs - 86400000); // seamless continuity
    this.recordDailyCheckIn(save, nowMs);
    return true;
  }

  public abandonDailyStreakRestore(save: SaveData): void {
    const ds = save.dailyStreak;
    ds.currentStreak = 0;
    ds.missedDays = 0;
    ds.canRestore = false;
    ds.lastClaimDate = null;
  }

  public claimDailyStreakChest(save: SaveData): { tubes: number; coins: number } {
    if (!save.dailyStreak.chestReady) return { tubes: 0, coins: 0 };
    save.dailyStreak.chestReady = false;
    save.addTubeStock += 2;
    save.coins += 100;
    return { tubes: 2, coins: 100 };
  }

  /**
   * Winning Streak (0 -> 1 -> 2 -> 3 => next level gets Magnet Ball!)
   */
  public advanceWinningStreak(save: SaveData): void {
    const ws = save.winningStreak;
    ws.progress = Math.min(GAMEPLAY_LIMITS.WINNING_STREAK_MAX, ws.progress + 1);
    if (ws.progress >= GAMEPLAY_LIMITS.WINNING_STREAK_MAX) {
      ws.magnetActiveForNext = true;
    }
  }

  public resetWinningStreak(save: SaveData): void {
    save.winningStreak.progress = 0;
    save.winningStreak.magnetActiveForNext = false;
  }

  public shouldWarnRestartForStreak(save: SaveData, netSteps: number): boolean {
    return (
      save.winningStreak.progress >= 1 &&
      netSteps > GAMEPLAY_LIMITS.WINNING_STREAK_RESTART_WARN_STEPS
    );
  }

  /**
   * Daily Challenge monthly milestones (7 / 14 / 21 / full month)
   */
  public getMonthCompletedCount(save: SaveData, year: number, monthIndex0: number): number {
    const prefix = `${year}-${String(monthIndex0 + 1).padStart(2, '0')}-`;
    return save.dailyCompletedDates.filter((d) => d.startsWith(prefix)).length;
  }

  public recordDailyChallengeWin(save: SaveData, dateKey: string): boolean {
    if (save.dailyCompletedDates.includes(dateKey)) return false;
    save.dailyCompletedDates.push(dateKey);
    save.coins += 50;
    return true;
  }

  /**
   * Level Coins progress chest (every 4 wins)
   */
  public advanceLevelCoinsChest(save: SaveData): { chestReady: boolean; bonusCoins: number } {
    save.levelCoinProgress++;
    if (save.levelCoinProgress >= GAMEPLAY_LIMITS.LEVEL_COINS_CHEST_STEP) {
      save.levelCoinProgress = 0;
      const bonus = 80;
      save.coins += bonus;
      return { chestReady: true, bonusCoins: bonus };
    }
    return { chestReady: false, bonusCoins: 0 };
  }

  /**
   * Fortune Wheel exact weighted spin (sum = 100%)
   */
  public spinFortuneWheel(
    save: SaveData,
    rng: () => number = Math.random,
    nowMs: number = Date.now()
  ): { slice: FortuneWheelSlice; sliceIndex: number; rewardText: string } {
    const today = getLocalDateKey(nowMs);
    if (save.fortuneWheelDateKey !== today) {
      save.fortuneWheelDateKey = today;
      save.fortuneWheelSpinsToday = 0;
    }
    save.fortuneWheelSpinsToday++;
    save.fortuneWheelLastLevel = save.currentLevel;

    const totalWeight = FORTUNE_WHEEL_SLICES.reduce((acc, s) => acc + s.weight, 0);
    let roll = rng() * totalWeight;
    let sliceIndex = FORTUNE_WHEEL_SLICES.length - 1;
    for (let i = 0; i < FORTUNE_WHEEL_SLICES.length; i++) {
      roll -= FORTUNE_WHEEL_SLICES[i].weight;
      if (roll <= 0) {
        sliceIndex = i;
        break;
      }
    }
    const slice = FORTUNE_WHEEL_SLICES[sliceIndex];
    let rewardText = slice.label;

    switch (slice.rewardType) {
      case 'coins':
        save.coins += slice.amount;
        break;
      case 'addTube':
        save.addTubeStock += slice.amount;
        break;
      case 'shuffle':
        save.shuffleStock += slice.amount;
        break;
      case 'undo':
        save.coins += slice.amount * 15;
        rewardText = `+${slice.amount * 15} Coins`;
        break;
      case 'skin': {
        const lockedBg = THEME_BACKGROUNDS.find((t) => !save.unlockedThemeBgs.includes(t.id));
        if (lockedBg) {
          save.unlockedThemeBgs.push(lockedBg.id);
          rewardText = `Unlocked ${lockedBg.name}!`;
        } else {
          save.coins += 250;
          rewardText = '+250 Coins (All Skins Owned)';
        }
        break;
      }
    }

    return { slice, sliceIndex, rewardText };
  }

  /**
   * 4-Dimensional Theme Store unlock & equip logic
   */
  public syncLevelUnlockedSkins(save: SaveData): void {
    for (const bg of THEME_BACKGROUNDS) {
      if (
        (bg.unlockType === 'free' ||
          (bg.unlockType === 'level' && save.currentLevel >= bg.unlockValue)) &&
        !save.unlockedThemeBgs.includes(bg.id)
      ) {
        save.unlockedThemeBgs.push(bg.id);
      }
    }
    for (const tube of TUBE_SKINS) {
      if (
        (tube.unlockType === 'free' ||
          (tube.unlockType === 'level' && save.currentLevel >= tube.unlockValue)) &&
        !save.unlockedTubeSkins.includes(tube.id)
      ) {
        save.unlockedTubeSkins.push(tube.id);
      }
    }
    for (const ball of BALL_SKINS) {
      if (
        (ball.unlockType === 'free' ||
          (ball.unlockType === 'level' && save.currentLevel >= ball.unlockValue)) &&
        !save.unlockedBallSkins.includes(ball.id)
      ) {
        save.unlockedBallSkins.push(ball.id);
      }
    }
  }

  public unlockWithCoins(
    save: SaveData,
    category: 'bg' | 'tube' | 'ball',
    id: string,
    cost: number
  ): boolean {
    if (save.coins < cost) return false;
    save.coins -= cost;
    this.grantSkin(save, category, id);
    return true;
  }

  public grantSkin(save: SaveData, category: 'bg' | 'tube' | 'ball', id: string): void {
    if (category === 'bg') {
      if (!save.unlockedThemeBgs.includes(id)) save.unlockedThemeBgs.push(id);
      save.selectedThemeBg = id;
    } else if (category === 'tube') {
      if (!save.unlockedTubeSkins.includes(id)) save.unlockedTubeSkins.push(id);
      save.selectedTubeSkin = id;
    } else if (category === 'ball') {
      if (!save.unlockedBallSkins.includes(id)) save.unlockedBallSkins.push(id);
      save.selectedBallSkin = id;
    }
  }

  public selectFullEffect(save: SaveData, effectId: FullTubeEffectId): void {
    if (!save.unlockedFullEffects.includes(effectId)) {
      save.unlockedFullEffects.push(effectId);
    }
    save.selectedFullEffect = effectId;
  }

  /**
   * Difficulty Assist tracker (design_spec 6.5):
   * Tracks replays after >= 5 moves, enforces 300s cooldown & daily limit.
   */
  public recordReplayForDifficultyAssist(
    save: SaveData,
    levelId: number,
    movesMade: number,
    nowMs: number = Date.now()
  ): { offerFreeTube: boolean; offerReplaceLevel: boolean } {
    const da = save.difficultyAssist;
    const today = getLocalDateKey(nowMs);
    if (da.dailyTriggerDate !== today) {
      da.dailyTriggerDate = today;
      da.dailyTriggerCount = 0;
    }
    if (da.levelId !== levelId) {
      da.levelId = levelId;
      da.replayCount = 0;
      da.triggeredThisLevel = false;
      da.inheritedExtraTubes = 0;
    }
    if (movesMade < GAMEPLAY_LIMITS.DIFFICULTY_ASSIST_MIN_MOVES_FOR_REPLAY) {
      return { offerFreeTube: false, offerReplaceLevel: false };
    }
    da.replayCount++;

    const cooldownOk =
      da.lastTriggerTimeMs === 0 ||
      nowMs - da.lastTriggerTimeMs >= GAMEPLAY_LIMITS.DIFFICULTY_ASSIST_TRIGGER_INTERVAL_MS;
    const dailyOk = da.dailyTriggerCount < GAMEPLAY_LIMITS.DIFFICULTY_ASSIST_DAILY_LIMIT;

    if (
      !da.triggeredThisLevel &&
      cooldownOk &&
      dailyOk &&
      da.replayCount >= GAMEPLAY_LIMITS.DIFFICULTY_ASSIST_REPLAY_THRESHOLD
    ) {
      return {
        offerFreeTube: da.replayCount === GAMEPLAY_LIMITS.DIFFICULTY_ASSIST_REPLAY_THRESHOLD,
        offerReplaceLevel: da.replayCount > GAMEPLAY_LIMITS.DIFFICULTY_ASSIST_REPLAY_THRESHOLD,
      };
    }
    return { offerFreeTube: false, offerReplaceLevel: false };
  }

  public markDifficultyAssistTriggered(save: SaveData, nowMs: number = Date.now()): void {
    const da = save.difficultyAssist;
    da.triggeredThisLevel = true;
    da.lastTriggerTimeMs = nowMs;
    da.dailyTriggerCount++;
  }
}
