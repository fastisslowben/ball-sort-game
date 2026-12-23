import {
  BallColorSpec,
  BallSkinSpec,
  BadsConfig,
  FortuneWheelSlice,
  FullEffectSpec,
  FullTubeEffectId,
  IadsConfigV2,
  LeaderboardTier,
  SettingsState,
  ThemeBackgroundSpec,
  TubeSkinSpec,
} from './types';

export const SAVE_STORAGE_KEY = 'cbs_save_v3';
export const LEGACY_SAVE_KEY_V1 = 'cbs_save_v1';
export const LEGACY_SAVE_KEY_V2 = 'cbs_save_v2';
export const CURRENT_SCHEMA_VERSION = 3;

// Geometry constants (Unity World Units from ball_sort_design_spec.md 5.1)
export const GEOMETRY = {
  DESIGN_WIDTH: 1080,
  DESIGN_HEIGHT: 1920,
  TOP_BAR_DESIGN_PX: 172,
  BOTTOM_RESERVE_DESIGN_PX: 240,
  PROP_BTN_DESIGN_PX: 168,
  PROP_CENTER_OFFSET_DESIGN_PX: 268,
  BADGE_DESIGN_PX: 64,
  TUBE_HEIGHT_WU: 4.84,
  TUBE_WIDTH_WU: 1.28,
  TUBE_BORDER_WU: 0.10,
  BALL_RADIUS_WU: 0.51,
  BALL_DIAMETER_WU: 1.02,
  BALL_SPACE_WU: 0.06,
  TOP_POS_PERCENT: 0.20,
  TOP_PADDING_PERCENT: 0.30,
  TUBE_SPACE_WU: 0.10,
  AVG_SPACE_COUNT: 7,
  ROW_WRAP_COUNT: 6,
  SPECIAL_TUBE_DEEP: 9,
  TUBE_WIDTH_TO_BALL: 1.24,
  ROW_GAP_TO_BALL: 1.30,
  LIFT_CLEARANCE_TO_BALL: 1.25,
} as const;

// Exact timing constants from ball_sort_ingame_vfx_feedback_spec.md
export const TIMING = {
  BOARD_SPAWN_TUBE_MS: 360,
  BOARD_SPAWN_TUBE_STAGGER_MS: 18,
  BOARD_SPAWN_BALL_MS: 140,
  BOARD_SPAWN_BALL_STAGGER_MS: 25,
  SELECT_LIFT_MS: 100,
  SELECT_LIFT_SLOW_MS: 200,
  CANCEL_DROP_MS: 100,
  ARC_MOVE_MS: 120,
  DROP_IN_TUBE_MS: 100,
  LAND_BOUNCE_MS: 80,
  MULTI_BALL_STAGGER_MS: 45,
  UNDO_LIFT_MS: 75,
  UNDO_ARC_MS: 90,
  UNDO_DROP_MS: 75,
  UNDO_STAGGER_MS: 30,
  FULL_PIPE_PULSE_MS: 467,
  CORK_APPEAR_MS: 500,
  CORK_DISAPPEAR_MS: 133,
  CANDLE_FADE_MS: 260,
  CANDLE_FIRE_MS: 350,
  ADD_TUBE_TOTAL_MS: 380,
  SHUFFLE_MS: 883,
  PRAISE_TOTAL_MS: 900,
  FLY_STAR_MS: 400,
  FLY_STAR_STAGGER_MS: 50,
  SETTLEMENT_DELAY_MS: 1400,
  SETTLEMENT_ENTER_MS: 1250,
  QUESTION_FLIP_MS: 200,
  CURTAIN_DISAPPEAR_MS: 420,
  VINE_BREAK_MS: 480,
  LIMIT_OUT_STAGES_MS: [483, 217, 167, 467] as readonly number[],
  MAGNET_PORTAL_MS: 220,
  MAGNET_TRANSFER_MS: 360,
  MAGNET_STAGGER_MS: 70,
  INVALID_SHAKE_MS: 160,
  CAMERA_MICRO_SHAKE_MS: 100,
  CAMERA_WIN_SHAKE_MS: 165,
  NO_MOVE_DELAY_MS: 1000,
  BUTTON_THROTTLE_MS: 150,
  MODAL_ANIM_MS: 233,
  PITCH_RESET_WINDOW_MS: 1500,
  DRAG_CANCEL_PX: 24,
} as const;

export const FULL_EFFECT_VIBRATION_DELAY_MS: Record<FullTubeEffectId, number> = {
  [FullTubeEffectId.None]: 200,
  [FullTubeEffectId.Stopper]: 360,
  [FullTubeEffectId.Candle]: 360,
};

// Single Source of Truth 13-color optical table (ball_sort_dev_spec.md 2.1)
export const BALL_COLORS: readonly BallColorSpec[] = [
  { id: 1,  name: 'Orange',   assetKey: 'ball_01_orange',   hex: '#F67500', highlightHex: '#F9AE69', rimHex: '#FE9E03', glyphKey: 'glyph_dot',     glyphChar: '●', startLevel: 1 },
  { id: 2,  name: 'Purple',   assetKey: 'ball_02_purple',   hex: '#5C00B2', highlightHex: '#9F6ACE', rimHex: '#8B0EF7', glyphKey: 'glyph_diamond', glyphChar: '◆', startLevel: 2 },
  { id: 3,  name: 'Green',    assetKey: 'ball_03_green',    hex: '#008D00', highlightHex: '#6CBC71', rimHex: '#00DD04', glyphKey: 'glyph_tri_up',  glyphChar: '▲', startLevel: 3 },
  { id: 4,  name: 'Red',      assetKey: 'ball_04_red',      hex: '#BB0000', highlightHex: '#D86A6B', rimHex: '#F70B0C', glyphKey: 'glyph_cross',   glyphChar: '✚', startLevel: 5 },
  { id: 5,  name: 'Silver',   assetKey: 'ball_05_silver',   hex: '#838383', highlightHex: '#9A9A9A', rimHex: '#AFB0AF', glyphKey: 'glyph_ring',    glyphChar: '○', startLevel: 5 },
  { id: 6,  name: 'Blue',     assetKey: 'ball_06_blue',     hex: '#0045B4', highlightHex: '#6F95D1', rimHex: '#0085F4', glyphKey: 'glyph_slash',   glyphChar: '╱', startLevel: 6 },
  { id: 7,  name: 'Yellow',   assetKey: 'ball_07_yellow',   hex: '#E1CB00', highlightHex: '#EADE69', rimHex: '#F9EA1B', glyphKey: 'glyph_star',    glyphChar: '★', startLevel: 7 },
  { id: 8,  name: 'Cyan',     assetKey: 'ball_08_cyan',     hex: '#00B3B3', highlightHex: '#62CDCC', rimHex: '#1BF5F2', glyphKey: 'glyph_eq',      glyphChar: '═', startLevel: 9 },
  { id: 9,  name: 'Magenta',  assetKey: 'ball_09_magenta',  hex: '#9B0084', highlightHex: '#C170B5', rimHex: '#E30BBF', glyphKey: 'glyph_heart',   glyphChar: '♥', startLevel: 20 },
  { id: 10, name: 'Pink',     assetKey: 'ball_10_pink',     hex: '#F47DE4', highlightHex: '#F081E0', rimHex: '#FEA5FA', glyphKey: 'glyph_flower',  glyphChar: '✿', startLevel: 30 },
  { id: 11, name: 'Lavender', assetKey: 'ball_11_lavender', hex: '#8885ED', highlightHex: '#9F9EEF', rimHex: '#C8C4F6', glyphKey: 'glyph_square',  glyphChar: '■', startLevel: 40 },
  { id: 12, name: 'Pine',     assetKey: 'ball_12_pine',     hex: '#00472E', highlightHex: '#668D82', rimHex: '#009540', glyphKey: 'glyph_tri_dn',  glyphChar: '▼', startLevel: 55 },
  { id: 13, name: 'Brown',    assetKey: 'ball_13_brown',    hex: '#5B2409', highlightHex: '#A88B7D', rimHex: '#9B3E0F', glyphKey: 'glyph_hash',    glyphChar: '#', startLevel: 80 },
] as const;

export const BALL_COLOR_MAP = new Map<number, BallColorSpec>(
  BALL_COLORS.map((c) => [c.id, c])
);

// 6 representative background themes (ball_sort_design_spec.md 3.4 & dev_spec 5.1)
export const THEME_BACKGROUNDS: readonly ThemeBackgroundSpec[] = [
  {
    id: 'THEME_DEFAULT_V3',
    name: 'Midnight Starry',
    image: './assets/images/bg_midnight_starry.webp',
    topHex: '#130F3A',
    midHex: '#110E37',
    bottomHex: '#0E0C33',
    polarity: 'dark',
    tubeWallHex: '#6F7FA2',
    needsTopScrim: false,
    unlockType: 'free',
    unlockValue: 0,
  },
  {
    id: 'THEME_CHARCOAL',
    name: 'Classic Charcoal',
    image: './assets/images/bg_classic_charcoal.webp',
    topHex: '#363636',
    midHex: '#363636',
    bottomHex: '#282828',
    polarity: 'dark',
    tubeWallHex: '#919191',
    needsTopScrim: false,
    unlockType: 'level',
    unlockValue: 4,
  },
  {
    id: 'THEME_LIGHT_MINT',
    name: 'Light Mint Oasis',
    image: './assets/images/bg_light_mint.webp',
    topHex: '#57C9A3',
    midHex: '#8FE7C3',
    bottomHex: '#1A5047',
    polarity: 'light',
    tubeWallHex: '#1D4B43',
    needsTopScrim: false,
    unlockType: 'free',
    unlockValue: 0,
  },
  {
    id: 'THEME_OCEAN_TWILIGHT',
    name: 'Ocean Twilight',
    image: './assets/images/bg_ocean_twilight.webp',
    topHex: '#28599E',
    midHex: '#164487',
    bottomHex: '#0D2142',
    polarity: 'dark',
    tubeWallHex: '#82B4E8',
    needsTopScrim: false,
    unlockType: 'coins',
    unlockValue: 300,
  },
  {
    id: 'THEME_WARM_SUNSET',
    name: 'Warm Sunset',
    image: './assets/images/bg_warm_sunset.webp',
    topHex: '#D75922',
    midHex: '#DA6A2F',
    bottomHex: '#7C2F26',
    polarity: 'dark',
    tubeWallHex: '#FFE0C2',
    needsTopScrim: true,
    unlockType: 'ad',
    unlockValue: 1,
  },
  {
    id: 'THEME_AURORA_VIOLET',
    name: 'Aurora Violet',
    image: './assets/images/bg_aurora_violet.webp',
    topHex: '#14132E',
    midHex: '#5D52A1',
    bottomHex: '#2D275B',
    polarity: 'dark',
    tubeWallHex: '#A69EE8',
    needsTopScrim: false,
    unlockType: 'coins',
    unlockValue: 600,
  },
] as const;

export const TUBE_SKINS: readonly TubeSkinSpec[] = [
  { id: 'TUBE_DEFAULT_V3', name: 'Crystal Tube',  image: './assets/images/tube_crystal_default.png', unlockType: 'free',  unlockValue: 0 },
  { id: 'TUBE_FROSTED',    name: 'Frosted Glass', image: './assets/images/tube_frosted_bottle.png',  unlockType: 'level', unlockValue: 3 },
  { id: 'TUBE_ALCHEMY',    name: 'Alchemy Flask', image: './assets/images/tube_alchemy_flask.png',   unlockType: 'coins', unlockValue: 300 },
  { id: 'TUBE_PRISM',      name: 'Prism Pillar',  image: './assets/images/tube_prism_pillar.png',    unlockType: 'ad',    unlockValue: 1 },
] as const;

export const BALL_SKINS: readonly BallSkinSpec[] = [
  { id: 'BALL_DEFAULT', name: 'Glossy Marble',  image: './assets/images/ball_skin_glossy.png', style: 'glossy', unlockType: 'free',  unlockValue: 0 },
  { id: 'BALL_GEM',     name: 'Crystal Gem',    image: './assets/images/ball_skin_gem.png',    style: 'gem',    unlockType: 'coins', unlockValue: 300 },
  { id: 'BALL_PEARL',   name: 'Satin Pearl',    image: './assets/images/ball_skin_pearl.png',  style: 'pearl',  unlockType: 'ad',    unlockValue: 1 },
  { id: 'BALL_WATER',   name: 'Liquid Sphere',  image: './assets/images/ball_skin_glossy.png', style: 'water',  unlockType: 'free',  unlockValue: 0 },
] as const;

export const FULL_EFFECTS: readonly FullEffectSpec[] = [
  { id: FullTubeEffectId.Stopper, name: 'Cork Stopper',    vibrationDelayMs: 360, unlockType: 'free',  unlockValue: 0 },
  { id: FullTubeEffectId.Candle,  name: 'Birthday Candle', vibrationDelayMs: 360, unlockType: 'free',  unlockValue: 0 },
  { id: FullTubeEffectId.None,    name: 'Starlight Burst', vibrationDelayMs: 200, unlockType: 'free',  unlockValue: 0 },
] as const;

// 17 QuestionLayout masks: index 0 is TOP ball (always 0 = visible)
export const QUESTION_LAYOUTS: readonly (readonly number[])[] = [
  [0, 1, 1, 1],
  [0, 1, 0, 1],
  [0, 0, 1, 1],
  [0, 1, 1, 0],
  [0, 0, 1, 0],
  [0, 1, 0, 0],
  [0, 0, 0, 1],
  [0, 1, 1, 1, 1, 1],
  [0, 1, 0, 1, 0, 1],
  [0, 0, 1, 1, 0, 1],
  [0, 1, 1, 0, 1, 1],
  [0, 0, 1, 0, 1, 1],
  [0, 1, 1, 1, 1, 1, 1, 1],
  [0, 1, 0, 1, 1, 0, 1, 1],
  [0, 0, 1, 1, 0, 1, 1, 0],
  [0, 1, 1, 0, 1, 0, 1, 1],
  [0, 0, 1, 0, 1, 0, 1, 0],
] as const;

export const PRAISE_TIERS = [
  { combo: 1, text: 'GOOD!',         audioKey: 'vo_01_good',         color: '#55D069', glow: '#146E30' },
  { combo: 2, text: 'AMAZING!',      audioKey: 'vo_02_amazing',      color: '#4CC9F0', glow: '#0D4A82' },
  { combo: 3, text: 'EXCELLENT!',    audioKey: 'vo_03_excellent',    color: '#F9CA09', glow: '#8F5B00' },
  { combo: 4, text: 'UNBELIEVABLE!', audioKey: 'vo_04_unbelievable', color: '#F47DE4', glow: '#7D1970' },
  { combo: 5, text: 'PERFECT!',      audioKey: 'vo_05_perfect',      color: '#FFE66D', glow: '#C45300' },
] as const;

export const FORTUNE_COOKIE_QUOTES: readonly string[] = [
  'Order emerges gracefully from every small calm step.',
  'Patience turns tangled colors into effortless harmony.',
  'A clear space creates room for brilliant solutions.',
  'Small consistent wins build unstoppable momentum.',
  'Every puzzle yields to a steady mind and curious eye.',
  'Today brings a pleasant surprise when you least expect it.',
  'Simplicity is the secret behind every master stroke.',
  'Trust the flow; the last piece always finds its home.',
];

// Exact 8-slice Fortune Wheel weights summing to 100% (design_spec 4.4(6))
export const FORTUNE_WHEEL_SLICES: readonly FortuneWheelSlice[] = [
  { id: 'w1', label: '+40 Coins',  weight: 23.0, rewardType: 'coins',   amount: 40,  color: '#634FC6' },
  { id: 'w2', label: '+2 Tubes',   weight: 8.0,  rewardType: 'addTube', amount: 2,   color: '#33C25D' },
  { id: 'w3', label: 'Rare Skin!', weight: 1.0,  rewardType: 'skin',    amount: 1,   color: '#F9CA09' },
  { id: 'w4', label: '+80 Coins',  weight: 17.5, rewardType: 'coins',   amount: 80,  color: '#4564D4' },
  { id: 'w5', label: '+1 Tube',    weight: 15.0, rewardType: 'addTube', amount: 1,   color: '#2B9ED8' },
  { id: 'w6', label: '+2 Shuffle', weight: 17.5, rewardType: 'shuffle', amount: 2,   color: '#9B4CC6' },
  { id: 'w7', label: '+150 Coins', weight: 9.0,  rewardType: 'coins',   amount: 150, color: '#EBB036' },
  { id: 'w8', label: '+3 Undo',    weight: 9.0,  rewardType: 'undo',    amount: 3,   color: '#E85D75' },
];

export const DEFAULT_SETTINGS: SettingsState = {
  soundEnabled: true,
  bgmEnabled: true,
  vibrationEnabled: true,
  colorblindGlyphs: false,
  autoImport: false,
  slowMode: false,
};

export const DEFAULT_IADS_CONFIG: IadsConfigV2 = {
  winCount: 5,
  showGapS: 60,
  rvOfftime: 60,
  winGap: 0,
  showBeforeNext: true,
  gameNew: true,
  gameReplay: true,
};

export const DEFAULT_BADS_CONFIG: BadsConfig = {
  winCount: 1,
  ramLimited: 0,
};

export const BEHAVIORAL_FEEDBACK_CONFIG = {
  intervalSteps: 3,
  startStep: 8,
  completionRate: 0.7,
  excludeInitialColor: true,
} as const;

export const GAMEPLAY_LIMITS = {
  FREE_UNDOS_PER_LEVEL: 5,
  INITIAL_ADD_TUBE_STOCK: 2,
  INITIAL_SHUFFLE_STOCK: 2,
  MAX_EXTRA_TUBES_PER_LEVEL: 2,
  SOLVER_NODE_BUDGET: 200_000,
  WINNING_STREAK_MAX: 3,
  WINNING_STREAK_RESTART_WARN_STEPS: 4,
  DAILY_STREAK_CYCLE_DAYS: 7,
  DAILY_STREAK_MAX_MISS_DAYS: 2,
  DAILY_STREAK_RESTORE_WINDOW_DAYS: 3,
  DIFFICULTY_ASSIST_TRIGGER_INTERVAL_MS: 300_000,
  DIFFICULTY_ASSIST_DAILY_LIMIT: 1,
  DIFFICULTY_ASSIST_MIN_MOVES_FOR_REPLAY: 5,
  DIFFICULTY_ASSIST_REPLAY_THRESHOLD: 3,
  LEVEL_COINS_CHEST_STEP: 4,
} as const;

export const LEADERBOARD_TIERS_ORDER: readonly LeaderboardTier[] = [
  LeaderboardTier.Bronze,
  LeaderboardTier.Silver,
  LeaderboardTier.Gold,
  LeaderboardTier.Platinum,
  LeaderboardTier.Diamond,
  LeaderboardTier.Master,
];

// DLB bot distribution per tier (dev_spec 3.3)
export const DLB_TIER_CONFIG: Record<LeaderboardTier, {
  counts: readonly [number, number, number, number, number];
  L: number;
  LTop: number;
  chaseCount: number;
  topRewardTubes: number;
}> = {
  [LeaderboardTier.Bronze]:   { counts: [29, 15, 4, 1, 0],  L: 15, LTop: 23, chaseCount: 1, topRewardTubes: 2 },
  [LeaderboardTier.Silver]:   { counts: [27, 14, 5, 2, 1],  L: 25, LTop: 35, chaseCount: 1, topRewardTubes: 3 },
  [LeaderboardTier.Gold]:     { counts: [23, 16, 6, 3, 1],  L: 35, LTop: 42, chaseCount: 1, topRewardTubes: 4 },
  [LeaderboardTier.Platinum]: { counts: [20, 16, 8, 3, 2],  L: 40, LTop: 52, chaseCount: 2, topRewardTubes: 5 },
  [LeaderboardTier.Diamond]:  { counts: [17, 16, 10, 4, 2], L: 46, LTop: 60, chaseCount: 2, topRewardTubes: 6 },
  [LeaderboardTier.Master]:   { counts: [13, 16, 11, 6, 3], L: 66, LTop: 78, chaseCount: 3, topRewardTubes: 8 },
};

export const DLB_RANK_GROUP_RATES = [
  { p: 0.10, min: 4,  max: 6 },
  { p: 0.30, min: 6,  max: 8 },
  { p: 0.50, min: 8,  max: 10 },
  { p: 0.70, min: 10, max: 14 },
  { p: 0.85, min: 14, max: 18 },
] as const;

export const WLB_TIER_FACTORS: Record<LeaderboardTier, { factor: number; minBase: number; maxBase: number; topCoins: number; topTubes: number }> = {
  [LeaderboardTier.Bronze]:   { factor: 0.5, minBase: 36.5, maxBase: 48.5, topCoins: 200, topTubes: 1 },
  [LeaderboardTier.Silver]:   { factor: 0.6, minBase: 45,   maxBase: 57,   topCoins: 250, topTubes: 2 },
  [LeaderboardTier.Gold]:     { factor: 0.8, minBase: 62,   maxBase: 74,   topCoins: 300, topTubes: 3 },
  [LeaderboardTier.Platinum]: { factor: 1.0, minBase: 73,   maxBase: 97,   topCoins: 350, topTubes: 5 },
  [LeaderboardTier.Diamond]:  { factor: 1.2, minBase: 90,   maxBase: 114,  topCoins: 400, topTubes: 6 },
  [LeaderboardTier.Master]:   { factor: 1.4, minBase: 107,  maxBase: 131,  topCoins: 450, topTubes: 8 },
};
