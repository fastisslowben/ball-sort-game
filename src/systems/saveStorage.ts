// Save read/write, idempotent claim locks and the v1 → v2 → v3 migration chain
// with userManualOverrides persistence (dev spec §4.3).
import { ITEMS_CONFIG, LEVEL_COINS } from '../core/constants';
import { FullTubeEffectId, type SaveDataV3, type SettingKey, type Settings } from '../core/types';

export const CURRENT_SCHEMA = 3;
export const SAVE_KEY = 'cbs_save';

export interface StorageLike {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

export class MemoryStorage implements StorageLike {
  map = new Map<string, string>();
  getItem(k: string) {
    return this.map.has(k) ? (this.map.get(k) as string) : null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

/** Remote / build defaults for settings — only applied where the user never chose manually. */
export const DEFAULT_SETTINGS: Settings = {
  sound: true,
  music: true,
  vibration: true,
  colorblind: false,
  autoImport: false,
  slowMode: false,
};

export const DEFAULT_UNLOCKED = ['TUBE_1', 'TUBE_DEFAULT_V3', 'BALL_1', 'BALL_1_1', 'BALL_15', 'THEME_DEFAULT_V3', 'THEME_1', 'EFFECT_none', 'EFFECT_stopper', 'EFFECT_candle'];

export function createDefaultSave(): SaveDataV3 {
  return {
    schemaVersion: 3,
    coins: 200,
    level: 1,
    mainWins: 0,
    items: { undo: ITEMS_CONFIG.freeUndoPerLevel, shuffle: ITEMS_CONFIG.initialShuffle, addTube: ITEMS_CONFIG.initialAddTube },
    settings: { ...DEFAULT_SETTINGS },
    userManualOverrides: {},
    skins: { tube: 'TUBE_DEFAULT_V3', ball: 'BALL_1', theme: 'THEME_DEFAULT_V3', effect: FullTubeEffectId.Stopper, unlocked: [...DEFAULT_UNLOCKED] },
    dailyChallenge: { completed: {}, claimedMilestones: [] },
    streak7: { days: 0, lastDate: null, totalCycles: 0 },
    winStreak: { progress: 0, magnetArmed: false },
    wheel: { dateKey: '', freeUsed: false, adSpins: 0 },
    levelCoins: { progress: 0, target: LEVEL_COINS.target },
    difficultyAssistState: { replayCount: 0, lastTriggerTs: 0, dayKey: '', dayCount: 0, triggeredLevelKeys: [], wholeTubeGranted: 0, replacePoolCursor: 0, inheritAddTubeDepth: 0 },
    dlb: null,
    wlb: null,
    ads: { removeAds: false, lastInterstitialTs: 0, lastRewardedTs: 0, winsSinceInterstitial: 0 },
    claimedSessionIds: [],
    cookiesCollected: [],
    tutorialDone: false,
  };
}

// ---------------------------------------------------------------------------
// Legacy schemas
// ---------------------------------------------------------------------------
/** v1: flat single-track save (no schemaVersion field, `version: 1`) */
export interface SaveDataV1 {
  version?: 1;
  level?: number;
  coins?: number | string;
  soundOn?: boolean | number;
  musicOn?: boolean | number;
  vibrateOn?: boolean | number;
  theme?: string;
  unlockedThemes?: string[];
  wholeTubeState?: { granted?: number; lastTs?: number } | number;
  undoCount?: number | string;
}

/** v2: nested settings and skins, still carrying `wholeTubeState`, no overrides */
export interface SaveDataV2 {
  schemaVersion: 2;
  level: number;
  coins: number;
  mainWins?: number;
  settings: Partial<Settings>;
  skins: { tube?: string; ball?: string; theme?: string; effect?: string; unlocked?: string[] };
  items?: { undo?: number; shuffle?: number; addTube?: number };
  wholeTubeState?: { granted?: number; lastTs?: number };
  claimedSessionIds?: string[];
}

export function MigrateInt(v: unknown, def: number): number {
  const n = typeof v === 'string' ? parseInt(v, 10) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) ? Math.trunc(n) : def;
}

export function MigrateString(v: unknown, def: string): string {
  return typeof v === 'string' && v.length > 0 ? v : def;
}

function bool(v: unknown, def: boolean): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  return def;
}

export function migrateV1toV2(v1: SaveDataV1): SaveDataV2 {
  const theme = MigrateString(v1.theme, 'THEME_DEFAULT_V3');
  const unlocked = Array.from(new Set([...(v1.unlockedThemes ?? []), theme]));
  const whole = typeof v1.wholeTubeState === 'number' ? { granted: v1.wholeTubeState, lastTs: 0 } : v1.wholeTubeState ?? {};
  return {
    schemaVersion: 2,
    level: Math.max(1, MigrateInt(v1.level, 1)),
    coins: Math.max(0, MigrateInt(v1.coins, 0)),
    settings: {
      sound: bool(v1.soundOn, DEFAULT_SETTINGS.sound),
      music: bool(v1.musicOn, DEFAULT_SETTINGS.music),
      vibration: bool(v1.vibrateOn, DEFAULT_SETTINGS.vibration),
    },
    skins: { theme, unlocked },
    items: { undo: MigrateInt(v1.undoCount, ITEMS_CONFIG.freeUndoPerLevel) },
    wholeTubeState: { granted: MigrateInt(whole.granted, 0), lastTs: MigrateInt(whole.lastTs, 0) },
  };
}

export function migrateV2toV3(v2: SaveDataV2): SaveDataV3 {
  const d = createDefaultSave();
  const s: SaveDataV3 = {
    ...d,
    level: Math.max(1, MigrateInt(v2.level, 1)),
    coins: Math.max(0, MigrateInt(v2.coins, d.coins)),
    mainWins: MigrateInt(v2.mainWins, Math.max(0, MigrateInt(v2.level, 1) - 1)),
    items: {
      undo: MigrateInt(v2.items?.undo, d.items.undo),
      shuffle: MigrateInt(v2.items?.shuffle, d.items.shuffle),
      addTube: MigrateInt(v2.items?.addTube, d.items.addTube),
    },
    settings: { ...d.settings, ...stripUndefined(v2.settings) },
    userManualOverrides: legacyOverrides(v2.settings),
    skins: {
      tube: MigrateString(v2.skins?.tube, d.skins.tube),
      ball: MigrateString(v2.skins?.ball, d.skins.ball),
      theme: MigrateString(v2.skins?.theme, d.skins.theme), // never force a new theme on old users
      effect: (MigrateString(v2.skins?.effect, d.skins.effect) as FullTubeEffectId),
      unlocked: Array.from(new Set([...d.skins.unlocked, ...(v2.skins?.unlocked ?? [])])),
    },
    claimedSessionIds: [...(v2.claimedSessionIds ?? [])],
  };
  // single-track wholeTubeState → difficultyAssistState
  s.difficultyAssistState = {
    ...d.difficultyAssistState,
    wholeTubeGranted: MigrateInt(v2.wholeTubeState?.granted, 0),
    lastTriggerTs: MigrateInt(v2.wholeTubeState?.lastTs, 0),
  };
  return s;
}

/** a legacy value that differs from the shipped default can only come from the user:
 * mark it as a manual override so a later default flip never overwrites it */
function legacyOverrides(settings: Partial<Settings> | undefined): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (!settings) return out;
  for (const [k, v] of Object.entries(settings)) {
    if (typeof v === 'boolean' && v !== DEFAULT_SETTINGS[k as SettingKey]) out[k] = true;
  }
  return out;
}

function stripUndefined<T extends object>(o: T | undefined): Partial<T> {
  const out: Partial<T> = {};
  if (!o) return out;
  for (const [k, v] of Object.entries(o)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}

/** run the migration chain once; unknown / corrupt input → fresh save */
export function migrate(raw: unknown): SaveDataV3 {
  if (!raw || typeof raw !== 'object') return createDefaultSave();
  const r = raw as Record<string, unknown>;
  const ver = typeof r.schemaVersion === 'number' ? r.schemaVersion : typeof r.version === 'number' ? (r.version as number) : 1;
  let cur: unknown = raw;
  let v = ver;
  if (v <= 1) {
    cur = migrateV1toV2(cur as SaveDataV1);
    v = 2;
  }
  if (v === 2) {
    cur = migrateV2toV3(cur as SaveDataV2);
    v = 3;
  }
  // fill any newly added v3 fields
  const d = createDefaultSave();
  const s = { ...d, ...(cur as SaveDataV3) };
  s.settings = { ...d.settings, ...s.settings };
  s.userManualOverrides = { ...(s.userManualOverrides ?? {}) };
  s.skins = { ...d.skins, ...s.skins };
  s.difficultyAssistState = { ...d.difficultyAssistState, ...s.difficultyAssistState };
  s.ads = { ...d.ads, ...s.ads };
  s.schemaVersion = 3;
  return s;
}

/**
 * Apply remote/default changes: only keys the user never toggled manually change.
 */
export function applyRemoteDefaults(save: SaveDataV3, defaults: Partial<Settings>): SaveDataV3 {
  for (const [k, v] of Object.entries(defaults) as Array<[SettingKey, boolean]>) {
    if (save.userManualOverrides[k] !== true) save.settings[k] = v;
  }
  return save;
}

/** user toggled a setting in the settings page */
export function setSettingManually(save: SaveDataV3, key: SettingKey, value: boolean): void {
  save.settings[key] = value;
  save.userManualOverrides[key] = true;
}

export class SaveStorage {
  data: SaveDataV3;

  constructor(private storage: StorageLike, private key = SAVE_KEY) {
    this.data = this.load();
  }

  load(): SaveDataV3 {
    let raw: unknown = null;
    try {
      const txt = this.storage.getItem(this.key);
      raw = txt ? JSON.parse(txt) : null;
    } catch {
      raw = null;
    }
    const s = migrate(raw);
    this.data = s;
    this.save();
    return s;
  }

  save(): void {
    try {
      this.storage.setItem(this.key, JSON.stringify(this.data));
    } catch {
      /* quota / private mode: keep in memory */
    }
  }

  setSetting(key: SettingKey, value: boolean): void {
    setSettingManually(this.data, key, value);
    this.save();
  }

  /** idempotent reward claim: returns false if this session was already paid out */
  claimOnce(levelSessionId: string, grant: (s: SaveDataV3) => void): boolean {
    if (this.data.claimedSessionIds.includes(levelSessionId)) return false;
    grant(this.data);
    this.data.claimedSessionIds.push(levelSessionId);
    if (this.data.claimedSessionIds.length > 200) this.data.claimedSessionIds.splice(0, this.data.claimedSessionIds.length - 200);
    this.save();
    return true;
  }

  reset(): void {
    this.data = createDefaultSave();
    this.save();
  }
}
