// Progression: daily calendar, 7-day streak with restore, win-streak chest + magnet,
// fortune wheel, level coin chest and the 4-dimension skin shop (design spec §4.4).
import { DAILY_CHALLENGE, LEVEL_COINS, STREAK7, THEME_RECIPES, WHEEL, WHEEL_PRIZES, WIN_STREAK } from '../core/constants';
import { FullTubeEffectId, type SaveDataV3 } from '../core/types';
import { daysBetween } from '../core/rng';
import type { Rng } from '../core/rng';

// ---------------------------------------------------------------------------
// 7-day streak
// ---------------------------------------------------------------------------
export type StreakStatus = 'checked' | 'already' | 'restorable' | 'reset' | 'reward';

export interface StreakResult {
  status: StreakStatus;
  days: number;
  reward?: { kind: 'addTube'; amount: number };
  missed?: number;
}

export const Streak7 = {
  /** pending check: is the chain broken but still restorable today? */
  inspect(save: SaveDataV3, today: string): { missed: number; restorable: boolean } {
    const s = save.streak7;
    if (!s.lastDate || s.days === 0) return { missed: 0, restorable: false };
    const gap = daysBetween(s.lastDate, today);
    const missed = Math.max(0, gap - 1);
    return { missed, restorable: missed > 0 && missed <= STREAK7.miss_days && gap <= STREAK7.restore_days };
  },

  /** called after a valid level win; `restore` = player watched an RV to keep the chain */
  checkIn(save: SaveDataV3, today: string, restore = false): StreakResult {
    const s = save.streak7;
    if (s.lastDate === today) return { status: 'already', days: s.days };
    const { missed, restorable } = Streak7.inspect(save, today);
    if (missed > 0 && !restore) {
      if (restorable) return { status: 'restorable', days: s.days, missed };
      s.days = 0;
    }
    if (missed > 0 && restore && !restorable) s.days = 0;
    s.days += 1;
    s.lastDate = today;
    if (s.days >= STREAK7.cycle) {
      s.days = 0;
      s.totalCycles += 1;
      save.items.addTube += STREAK7.reward_counts;
      return { status: 'reward', days: STREAK7.cycle, reward: { kind: 'addTube', amount: STREAK7.reward_counts } };
    }
    return { status: missed > 0 && !restore ? 'reset' : 'checked', days: s.days };
  },

  /** player declined the restore: chain restarts from day 1 */
  giveUp(save: SaveDataV3, today: string): StreakResult {
    save.streak7.days = 0;
    save.streak7.lastDate = null;
    return Streak7.checkIn(save, today);
  },
};

// ---------------------------------------------------------------------------
// Win streak (0 → 3) + magnet reward + restart warning
// ---------------------------------------------------------------------------
export const WinStreak = {
  onWin(save: SaveDataV3): number {
    const w = save.winStreak;
    w.progress = Math.min(WIN_STREAK.max, w.progress + 1);
    if (w.progress >= WIN_STREAK.max) w.magnetArmed = true;
    return w.progress;
  },
  /** at level start: consume the armed magnet; returns true if this level gets a magnet ball */
  consumeMagnet(save: SaveDataV3): boolean {
    const w = save.winStreak;
    if (!w.magnetArmed) return false;
    w.magnetArmed = false;
    w.progress = 0;
    return true;
  },
  needsRestartWarning(save: SaveDataV3, netSteps: number): boolean {
    const p = save.winStreak.progress;
    return p >= 1 && p <= 3 && netSteps > WIN_STREAK.restartWarnSteps;
  },
  breakStreak(save: SaveDataV3): void {
    save.winStreak.progress = 0;
    save.winStreak.magnetArmed = false;
  },
  /** skip button suppressed while a streak is running (no free streak farming) */
  skipSuppressed(save: SaveDataV3): boolean {
    return save.winStreak.progress > 0;
  },
};

// ---------------------------------------------------------------------------
// Daily calendar
// ---------------------------------------------------------------------------
export const DailyCalendar = {
  isUnlocked(save: SaveDataV3): boolean {
    return DAILY_CHALLENGE.enable && save.mainWins >= DAILY_CHALLENGE.start;
  },
  complete(save: SaveDataV3, dk: string): string[] {
    save.dailyChallenge.completed[dk] = true;
    const month = dk.slice(0, 7);
    const count = Object.keys(save.dailyChallenge.completed).filter((k) => k.startsWith(month)).length;
    const [y, m] = month.split('-').map(Number);
    const daysInMonth = new Date(y, m, 0).getDate();
    const newly: string[] = [];
    for (const ms of [...DAILY_CHALLENGE.milestones, daysInMonth]) {
      const id = `${month}:${ms === daysInMonth ? 'full' : ms}`;
      if (count >= ms && !save.dailyChallenge.claimedMilestones.includes(id)) {
        save.dailyChallenge.claimedMilestones.push(id);
        save.coins += ms === daysInMonth ? 500 : 100;
        newly.push(id);
      }
    }
    return newly;
  },
  monthCount(save: SaveDataV3, month: string): number {
    return Object.keys(save.dailyChallenge.completed).filter((k) => k.startsWith(month)).length;
  },
};

// ---------------------------------------------------------------------------
// Fortune wheel — weights sum to exactly 100
// ---------------------------------------------------------------------------
export const FortuneWheel = {
  weights: WHEEL.weights,
  totalWeight(): number {
    return WHEEL.weights.reduce((a, b) => a + b, 0);
  },
  pick(rng: Rng): number {
    let r = rng.next() * FortuneWheel.totalWeight();
    for (let i = 0; i < WHEEL.weights.length; i++) {
      r -= WHEEL.weights[i];
      if (r < 0) return i;
    }
    return WHEEL.weights.length - 1;
  },
  refresh(save: SaveDataV3, today: string): void {
    if (save.wheel.dateKey !== today) save.wheel = { dateKey: today, freeUsed: false, adSpins: 0 };
  },
  spinsLeft(save: SaveDataV3): { free: number; ad: number } {
    return { free: save.wheel.freeUsed ? 0 : WHEEL.freeSpins, ad: WHEEL.adSpins - save.wheel.adSpins };
  },
  grant(save: SaveDataV3, index: number): string {
    const p = WHEEL_PRIZES[index];
    switch (p.kind) {
      case 'coins': save.coins += p.amount; break;
      case 'undo': save.items.undo += p.amount; break;
      case 'addTube': save.items.addTube += p.amount; break;
      case 'shuffle': save.items.shuffle += p.amount; break;
      case 'skin': {
        const locked = SHOP_CATALOG.filter((i) => !save.skins.unlocked.includes(i.id));
        if (locked.length) save.skins.unlocked.push(locked[locked.length - 1].id);
        else save.coins += 500;
        break;
      }
    }
    return p.label;
  },
};

export const LevelCoins = {
  onWin(save: SaveDataV3): number | null {
    if (save.mainWins < LEVEL_COINS.start_level) return null;
    save.levelCoins.progress += 1;
    if (save.levelCoins.progress >= save.levelCoins.target) {
      save.levelCoins.progress = 0;
      save.levelCoins.target = save.levelCoins.target === 4 ? 6 : 4;
      return LEVEL_COINS.reward;
    }
    return null;
  },
};

// ---------------------------------------------------------------------------
// Skin shop catalog — tube 16, ball 20, theme 37, effect 3
// ---------------------------------------------------------------------------
export type ShopCategory = 'tube' | 'ball' | 'theme' | 'effect';
export type UnlockRule = { type: 'free' } | { type: 'level'; level: number; ad: boolean } | { type: 'coins'; price: number } | { type: 'ad' };

export interface ShopItem {
  id: string;
  category: ShopCategory;
  unlock: UnlockRule;
  /** visual recipe index: tube texture (0..3), ball style (0..5), theme recipe (0..5) */
  recipe: number;
  hue: number; // tint rotation in degrees for variants
  name: string;
}

function tubeItems(): ShopItem[] {
  const names = ['Crystal', 'Frost', 'Culture', 'Prism'];
  const out: ShopItem[] = [];
  const push = (id: string, unlock: UnlockRule, k: number) =>
    out.push({ id, category: 'tube', unlock, recipe: k % 4, hue: Math.floor(k / 4) * 70, name: `${names[k % 4]} ${Math.floor(k / 4) + 1}` });
  push('TUBE_1', { type: 'free' }, 0);
  push('TUBE_DEFAULT_V3', { type: 'free' }, 0);
  push('TUBE_2', { type: 'level', level: 9, ad: false }, 1);
  const lv = [28, 45, 70, 100, 140, 180, 220, 260];
  [3, 4, 5, 6, 7, 8, 9, 10].forEach((n, i) => push(`TUBE_${n}`, { type: 'level', level: lv[i], ad: true }, n - 1));
  push('TUBE_11', { type: 'coins', price: 600 }, 10);
  push('TUBE_12', { type: 'coins', price: 600 }, 11);
  push('TUBE_13', { type: 'level', level: 270, ad: true }, 12);
  push('TUBE_14', { type: 'level', level: 287, ad: true }, 13);
  push('TUBE_15', { type: 'ad' }, 14);
  return out;
}

function ballItems(): ShopItem[] {
  const styles = ['Glossy', 'Candy', 'Matte', 'Gem', 'Pearl', 'Glyph'];
  const out: ShopItem[] = [];
  const push = (id: string, unlock: UnlockRule, k: number) =>
    out.push({ id, category: 'ball', unlock, recipe: k % 6, hue: 0, name: `${styles[k % 6]} ${Math.floor(k / 6) + 1}` });
  push('BALL_1', { type: 'free' }, 0);
  push('BALL_1_1', { type: 'free' }, 1);
  push('BALL_15', { type: 'free' }, 4);
  const lv = [140, 200, 260, 330, 400, 480, 560, 640, 760, 880, 1000, 1200, 1500, 2000];
  const ids = [2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 16, 17];
  ids.forEach((n, i) => push(`BALL_${n}`, { type: 'level', level: lv[i], ad: true }, n));
  push('BALL_13', { type: 'coins', price: 600 }, 13);
  push('BALL_14', { type: 'coins', price: 800 }, 14);
  push('BALL_8', { type: 'coins', price: 3000 }, 8);
  push('BALL_18', { type: 'ad' }, 18);
  push('BALL_19', { type: 'ad' }, 19);
  return out;
}

function themeItems(): ShopItem[] {
  const out: ShopItem[] = [];
  const recipeName = (r: number) => THEME_RECIPES[r].name;
  const push = (id: string, unlock: UnlockRule, k: number) => {
    const recipe = k % 6;
    const variant = Math.floor(k / 6);
    out.push({ id, category: 'theme', unlock, recipe, hue: variant * 24, name: `${recipeName(recipe)}${variant ? ' ' + (variant + 1) : ''}` });
  };
  push('THEME_DEFAULT_V3', { type: 'free' }, 0);
  push('THEME_1', { type: 'free' }, 1);
  push('THEME_2', { type: 'level', level: 4, ad: false }, 2);
  push('THEME_19', { type: 'level', level: 20, ad: false }, 3);
  const coinThemes: Record<number, number> = { 3: 1000, 20: 1000, 24: 1000, 25: 1000, 30: 1000, 33: 1000, 36: 5000 };
  let lvIdx = 0;
  for (let n = 3; n <= 36; n++) {
    if (n === 19) continue;
    const k = n + 1;
    if (coinThemes[n]) push(`THEME_${n}`, { type: 'coins', price: coinThemes[n] }, k);
    else if (n >= 8) {
      const level = Math.round(42 + (lvIdx++ / 21) * (1500 - 42));
      push(`THEME_${n}`, { type: 'level', level, ad: true }, k);
    } else push(`THEME_${n}`, { type: 'ad' }, k);
  }
  return out;
}

function effectItems(): ShopItem[] {
  return [
    { id: FullTubeEffectId.None, category: 'effect', unlock: { type: 'free' }, recipe: 0, hue: 0, name: 'Sparkle' },
    { id: FullTubeEffectId.Stopper, category: 'effect', unlock: { type: 'free' }, recipe: 1, hue: 0, name: 'Cork' },
    { id: FullTubeEffectId.Candle, category: 'effect', unlock: { type: 'free' }, recipe: 2, hue: 0, name: 'Candle' },
  ];
}

export const SHOP_CATALOG: ShopItem[] = [...tubeItems(), ...ballItems(), ...themeItems(), ...effectItems()];

export function shopItem(id: string): ShopItem | undefined {
  return SHOP_CATALOG.find((i) => i.id === id);
}

export type UnlockCheck = { state: 'owned' } | { state: 'buy'; price: number } | { state: 'ad' } | { state: 'locked'; level: number } | { state: 'free' };

export function unlockState(save: SaveDataV3, item: ShopItem): UnlockCheck {
  if (save.skins.unlocked.includes(item.id)) return { state: 'owned' };
  const u = item.unlock;
  switch (u.type) {
    case 'free': return { state: 'free' };
    case 'coins': return { state: 'buy', price: u.price };
    case 'ad': return { state: 'ad' };
    case 'level':
      if (save.mainWins + 1 < u.level) return { state: 'locked', level: u.level };
      return u.ad ? { state: 'ad' } : { state: 'free' };
  }
}

export function buyWithCoins(save: SaveDataV3, item: ShopItem): boolean {
  const s = unlockState(save, item);
  if (s.state !== 'buy' || save.coins < s.price) return false;
  save.coins -= s.price;
  save.skins.unlocked.push(item.id);
  return true;
}

export function unlockFree(save: SaveDataV3, item: ShopItem): boolean {
  const s = unlockState(save, item);
  if (s.state !== 'free' && s.state !== 'ad') return false;
  save.skins.unlocked.push(item.id);
  return true;
}

export function equip(save: SaveDataV3, item: ShopItem): void {
  if (!save.skins.unlocked.includes(item.id)) return;
  if (item.category === 'effect') save.skins.effect = item.id as FullTubeEffectId;
  else save.skins[item.category] = item.id;
}
