import {
  CURRENT_SCHEMA_VERSION,
  DEFAULT_SETTINGS,
  GAMEPLAY_LIMITS,
  LEGACY_SAVE_KEY_V1,
  LEGACY_SAVE_KEY_V2,
  SAVE_STORAGE_KEY,
} from '../core/constants';
import {
  FullTubeEffectId,
  LeaderboardTier,
  SaveData,
  SettingsState,
} from '../core/types';

export function getLocalDateKey(nowMs: number = Date.now()): string {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getLocalWeekKey(nowMs: number = Date.now()): string {
  const d = new Date(nowMs);
  const jan1 = new Date(d.getFullYear(), 0, 1);
  const dayOfYear = Math.floor((d.getTime() - jan1.getTime()) / 86400000) + 1;
  const week = Math.ceil((dayOfYear + jan1.getDay()) / 7);
  return `${d.getFullYear()}-W${String(week).padStart(2, '0')}`;
}

export function createDefaultSaveData(nowMs: number = Date.now()): SaveData {
  const today = getLocalDateKey(nowMs);
  const weekKey = getLocalWeekKey(nowMs);
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    currentLevel: 1,
    totalWins: 0,
    coins: 200,
    levelCoinProgress: 0,
    addTubeStock: GAMEPLAY_LIMITS.INITIAL_ADD_TUBE_STOCK,
    shuffleStock: GAMEPLAY_LIMITS.INITIAL_SHUFFLE_STOCK,
    removeAds: false,
    settings: { ...DEFAULT_SETTINGS },
    userManualOverrides: {},
    selectedThemeBg: 'THEME_DEFAULT_V3',
    selectedTubeSkin: 'TUBE_DEFAULT_V3',
    selectedBallSkin: 'BALL_DEFAULT',
    selectedFullEffect: FullTubeEffectId.Stopper,
    unlockedThemeBgs: ['THEME_DEFAULT_V3', 'THEME_LIGHT_MINT'],
    unlockedTubeSkins: ['TUBE_DEFAULT_V3'],
    unlockedBallSkins: ['BALL_DEFAULT', 'BALL_WATER'],
    unlockedFullEffects: [
      FullTubeEffectId.Stopper,
      FullTubeEffectId.Candle,
      FullTubeEffectId.None,
    ],
    dailyCompletedDates: [],
    dailyStreak: {
      currentStreak: 0,
      lastClaimDate: null,
      missedDays: 0,
      totalCompletedDays: 0,
      canRestore: false,
      chestReady: false,
    },
    winningStreak: {
      progress: 0,
      magnetActiveForNext: false,
    },
    difficultyAssist: {
      levelId: 1,
      replayCount: 0,
      lastTriggerTimeMs: 0,
      dailyTriggerDate: today,
      dailyTriggerCount: 0,
      triggeredThisLevel: false,
      replacePoolCursor: 0,
      inheritedExtraTubes: 0,
    },
    leaderboard: {
      tier: LeaderboardTier.Bronze,
      dailyDateKey: today,
      dailyScore: 0,
      dailyLastTickMs: nowMs,
      dailyIdleCycles: 0,
      dailyBots: [],
      dailyClaimedDate: null,
      weeklyKey: weekKey,
      weeklyScore: 0,
      weeklySlotIndex: 0,
      weeklyBots: [],
      weeklyClaimedKey: null,
    },
    fortuneWheelLastLevel: 0,
    fortuneWheelSpinsToday: 0,
    fortuneWheelDateKey: today,
    collectedCookies: 0,
    claimedSessionIds: [],
    lastInterstitialTimeMs: 0,
    lastRewardedVideoTimeMs: 0,
    winsSinceLastInterstitial: 0,
    activeLevel: null,
  };
}

/**
 * Schema Migration Engine (ball_sort_dev_spec.md 4.3):
 * Runs sequential v1 -> v2 -> v3 migration, preserves legacy unlocked skins & progress,
 * migrates wholeTubeState -> difficultyAssist, and respects userManualOverrides.
 */
export function migrateSaveData(
  raw: unknown,
  remoteDefaults?: Partial<SettingsState>,
  nowMs: number = Date.now()
): SaveData {
  const base = createDefaultSaveData(nowMs);
  if (!raw || typeof raw !== 'object') {
    return applyRemoteSettingDefaults(base, remoteDefaults);
  }

  const obj = { ...(raw as Record<string, unknown>) };
  let version = typeof obj.schemaVersion === 'number' ? obj.schemaVersion : 1;

  // Step 1: v1 -> v2 migration
  if (version < 2) {
    // Legacy v1 flat keys support: level -> currentLevel, wholeTubeState -> difficultyAssist
    if (typeof obj.level === 'number' && typeof obj.currentLevel !== 'number') {
      obj.currentLevel = Math.max(1, Math.floor(obj.level));
    }
    if (typeof obj.sound === 'boolean' || typeof obj.music === 'boolean' || typeof obj.vibrate === 'boolean') {
      const legacySettings = (obj.settings as Record<string, unknown>) ?? {};
      const overrides = (obj.userManualOverrides as Record<string, boolean>) ?? {};
      if (typeof obj.sound === 'boolean') {
        legacySettings.soundEnabled = obj.sound;
        overrides.soundEnabled = true;
      }
      if (typeof obj.music === 'boolean') {
        legacySettings.bgmEnabled = obj.music;
        overrides.bgmEnabled = true;
      }
      if (typeof obj.vibrate === 'boolean') {
        legacySettings.vibrationEnabled = obj.vibrate;
        overrides.vibrationEnabled = true;
      }
      obj.settings = legacySettings;
      obj.userManualOverrides = overrides;
    }
    if (obj.wholeTubeState && typeof obj.wholeTubeState === 'object') {
      const wt = obj.wholeTubeState as Record<string, unknown>;
      obj.difficultyAssist = {
        ...base.difficultyAssist,
        replayCount: typeof wt.replayCount === 'number' ? wt.replayCount : 0,
        dailyTriggerCount: typeof wt.dailyCount === 'number' ? wt.dailyCount : 0,
        inheritedExtraTubes: typeof wt.extraTubes === 'number' ? wt.extraTubes : 0,
      };
    }
    if (typeof obj.selectedTheme === 'string' && typeof obj.selectedThemeBg !== 'string') {
      obj.selectedThemeBg = obj.selectedTheme;
    }
    if (Array.isArray(obj.unlockedThemes) && !Array.isArray(obj.unlockedThemeBgs)) {
      obj.unlockedThemeBgs = obj.unlockedThemes;
    }
    version = 2;
  }

  // Step 2: v2 -> v3 migration
  if (version < 3) {
    if (!obj.userManualOverrides || typeof obj.userManualOverrides !== 'object') {
      obj.userManualOverrides = {};
    }
    if (!Array.isArray(obj.claimedSessionIds)) {
      obj.claimedSessionIds = [];
    }
    if (typeof obj.shuffleStock !== 'number') {
      obj.shuffleStock = GAMEPLAY_LIMITS.INITIAL_SHUFFLE_STOCK;
    }
    version = 3;
  }

  // Merge safely into base schema so every nested field is well-typed & non-null
  const merged: SaveData = {
    ...base,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    currentLevel: safePositiveInt(obj.currentLevel, base.currentLevel),
    totalWins: safeNonNegInt(obj.totalWins, base.totalWins),
    coins: safeNonNegInt(obj.coins, base.coins),
    levelCoinProgress: safeNonNegInt(obj.levelCoinProgress, base.levelCoinProgress),
    addTubeStock: safeNonNegInt(obj.addTubeStock, base.addTubeStock),
    shuffleStock: safeNonNegInt(obj.shuffleStock, base.shuffleStock),
    removeAds: typeof obj.removeAds === 'boolean' ? obj.removeAds : base.removeAds,
    settings: {
      ...base.settings,
      ...(typeof obj.settings === 'object' && obj.settings !== null
        ? sanitizeSettings(obj.settings as Record<string, unknown>)
        : {}),
    },
    userManualOverrides: sanitizeOverrides(obj.userManualOverrides),
    selectedThemeBg:
      typeof obj.selectedThemeBg === 'string' && obj.selectedThemeBg.length > 0
        ? obj.selectedThemeBg
        : base.selectedThemeBg,
    selectedTubeSkin:
      typeof obj.selectedTubeSkin === 'string' && obj.selectedTubeSkin.length > 0
        ? obj.selectedTubeSkin
        : base.selectedTubeSkin,
    selectedBallSkin:
      typeof obj.selectedBallSkin === 'string' && obj.selectedBallSkin.length > 0
        ? obj.selectedBallSkin
        : base.selectedBallSkin,
    selectedFullEffect: isValidFullEffect(obj.selectedFullEffect)
      ? obj.selectedFullEffect
      : base.selectedFullEffect,
    unlockedThemeBgs: uniqueStrings(obj.unlockedThemeBgs, base.unlockedThemeBgs),
    unlockedTubeSkins: uniqueStrings(obj.unlockedTubeSkins, base.unlockedTubeSkins),
    unlockedBallSkins: uniqueStrings(obj.unlockedBallSkins, base.unlockedBallSkins),
    unlockedFullEffects: Array.isArray(obj.unlockedFullEffects)
      ? (obj.unlockedFullEffects.filter(isValidFullEffect) as FullTubeEffectId[])
      : base.unlockedFullEffects,
    dailyCompletedDates: Array.isArray(obj.dailyCompletedDates)
      ? obj.dailyCompletedDates.filter((s): s is string => typeof s === 'string')
      : base.dailyCompletedDates,
    dailyStreak: {
      ...base.dailyStreak,
      ...(typeof obj.dailyStreak === 'object' && obj.dailyStreak !== null
        ? (obj.dailyStreak as Partial<SaveData['dailyStreak']>)
        : {}),
    },
    winningStreak: {
      ...base.winningStreak,
      ...(typeof obj.winningStreak === 'object' && obj.winningStreak !== null
        ? (obj.winningStreak as Partial<SaveData['winningStreak']>)
        : {}),
    },
    difficultyAssist: {
      ...base.difficultyAssist,
      ...(typeof obj.difficultyAssist === 'object' && obj.difficultyAssist !== null
        ? (obj.difficultyAssist as Partial<SaveData['difficultyAssist']>)
        : {}),
    },
    leaderboard: {
      ...base.leaderboard,
      ...(typeof obj.leaderboard === 'object' && obj.leaderboard !== null
        ? (obj.leaderboard as Partial<SaveData['leaderboard']>)
        : {}),
    },
    fortuneWheelLastLevel: safeNonNegInt(obj.fortuneWheelLastLevel, base.fortuneWheelLastLevel),
    fortuneWheelSpinsToday: safeNonNegInt(obj.fortuneWheelSpinsToday, base.fortuneWheelSpinsToday),
    fortuneWheelDateKey:
      typeof obj.fortuneWheelDateKey === 'string' ? obj.fortuneWheelDateKey : base.fortuneWheelDateKey,
    collectedCookies: safeNonNegInt(obj.collectedCookies, base.collectedCookies),
    claimedSessionIds: Array.isArray(obj.claimedSessionIds)
      ? obj.claimedSessionIds.filter((s): s is string => typeof s === 'string').slice(-100)
      : [],
    lastInterstitialTimeMs: safeNonNegInt(obj.lastInterstitialTimeMs, 0),
    lastRewardedVideoTimeMs: safeNonNegInt(obj.lastRewardedVideoTimeMs, 0),
    winsSinceLastInterstitial: safeNonNegInt(obj.winsSinceLastInterstitial, 0),
    activeLevel: isValidActiveLevel(obj.activeLevel) ? obj.activeLevel : null,
  };

  // Ensure selected skins are always unlocked
  if (!merged.unlockedThemeBgs.includes(merged.selectedThemeBg)) {
    merged.unlockedThemeBgs.push(merged.selectedThemeBg);
  }
  if (!merged.unlockedTubeSkins.includes(merged.selectedTubeSkin)) {
    merged.unlockedTubeSkins.push(merged.selectedTubeSkin);
  }
  if (!merged.unlockedBallSkins.includes(merged.selectedBallSkin)) {
    merged.unlockedBallSkins.push(merged.selectedBallSkin);
  }

  return applyRemoteSettingDefaults(merged, remoteDefaults);
}

/**
 * Remote config default overrides ONLY apply to keys the user has NOT manually toggled.
 */
export function applyRemoteSettingDefaults(
  save: SaveData,
  remoteDefaults?: Partial<SettingsState>
): SaveData {
  if (!remoteDefaults) return save;
  const nextSettings = { ...save.settings };
  (Object.keys(remoteDefaults) as Array<keyof SettingsState>).forEach((key) => {
    const val = remoteDefaults[key];
    if (typeof val === 'boolean' && save.userManualOverrides[key] !== true) {
      nextSettings[key] = val;
    }
  });
  return { ...save, settings: nextSettings };
}

/**
 * Toggle a user setting and permanently mark userManualOverrides[key] = true.
 */
export function setUserSetting(
  save: SaveData,
  key: keyof SettingsState,
  value: boolean
): void {
  save.settings[key] = value;
  save.userManualOverrides[key] = true;
}

/**
 * Idempotency lock for level completion rewards (dev_spec 4.1).
 * Returns true if newly claimed, false if already claimed before.
 */
export function claimSessionOnce(save: SaveData, sessionId: string): boolean {
  if (!sessionId) return false;
  if (save.claimedSessionIds.includes(sessionId)) {
    return false;
  }
  save.claimedSessionIds.push(sessionId);
  if (save.claimedSessionIds.length > 100) {
    save.claimedSessionIds = save.claimedSessionIds.slice(-100);
  }
  return true;
}

function safePositiveInt(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.floor(v) : fallback;
}

function safeNonNegInt(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : fallback;
}

function sanitizeSettings(raw: Record<string, unknown>): Partial<SettingsState> {
  const out: Partial<SettingsState> = {};
  const keys: Array<keyof SettingsState> = [
    'soundEnabled',
    'bgmEnabled',
    'vibrationEnabled',
    'colorblindGlyphs',
    'autoImport',
    'slowMode',
  ];
  for (const k of keys) {
    if (typeof raw[k] === 'boolean') out[k] = raw[k] as boolean;
  }
  return out;
}

function sanitizeOverrides(raw: unknown): Record<string, boolean> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === true) out[k] = true;
  }
  return out;
}

function uniqueStrings(raw: unknown, fallback: string[]): string[] {
  const set = new Set<string>(fallback);
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string' && item.length > 0) set.add(item);
    }
  }
  return Array.from(set);
}

function isValidFullEffect(v: unknown): v is FullTubeEffectId {
  return (
    v === FullTubeEffectId.None ||
    v === FullTubeEffectId.Stopper ||
    v === FullTubeEffectId.Candle
  );
}

function isValidActiveLevel(v: unknown): v is NonNullable<SaveData['activeLevel']> {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.levelId === 'number' &&
    Array.isArray(o.tubes) &&
    o.tubes.length >= 2 &&
    typeof o.levelSessionId === 'string'
  );
}

export class SaveStorage {
  private storage: Storage | null;

  constructor(storage?: Storage) {
    if (storage) {
      this.storage = storage;
    } else if (typeof window !== 'undefined' && window.localStorage) {
      this.storage = window.localStorage;
    } else {
      this.storage = null;
    }
  }

  public load(remoteDefaults?: Partial<SettingsState>, nowMs: number = Date.now()): SaveData {
    if (!this.storage) {
      return applyRemoteSettingDefaults(createDefaultSaveData(nowMs), remoteDefaults);
    }

    const keysToTry = [SAVE_STORAGE_KEY, LEGACY_SAVE_KEY_V2, LEGACY_SAVE_KEY_V1];
    for (const key of keysToTry) {
      const rawStr = this.storage.getItem(key);
      if (!rawStr) continue;
      try {
        const parsed: unknown = JSON.parse(rawStr);
        const migrated = migrateSaveData(parsed, remoteDefaults, nowMs);
        // Persist migrated v3 format & clean up legacy key if needed
        this.save(migrated);
        return migrated;
      } catch {
        // Corrupted JSON -> self-heal cleanly to defaults
        this.storage.removeItem(key);
      }
    }

    const fresh = applyRemoteSettingDefaults(createDefaultSaveData(nowMs), remoteDefaults);
    this.save(fresh);
    return fresh;
  }

  public save(data: SaveData): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(SAVE_STORAGE_KEY, JSON.stringify(data));
    } catch {
      // Ignore quota errors cleanly
    }
  }

  public clearAll(): void {
    if (!this.storage) return;
    this.storage.removeItem(SAVE_STORAGE_KEY);
    this.storage.removeItem(LEGACY_SAVE_KEY_V2);
    this.storage.removeItem(LEGACY_SAVE_KEY_V1);
  }
}
