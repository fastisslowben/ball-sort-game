// Geometry, color table, timing constants and default config baselines.
// Every number here is taken verbatim from the three spec documents (gate #10).
import { FullTubeEffectId } from './types';

// ---------------------------------------------------------------------------
// §2.1 dev spec — ball color element truth table (ID 0..13)
// ---------------------------------------------------------------------------
export interface BallColorDef {
  id: number;
  key: string;
  center: string;
  highlight: string;
  rim: string;
  glyph: string;
  glyphKey: string;
  startLevel: number;
  name: string;
}

export const BALL_COLORS: BallColorDef[] = [
  { id: 0, key: 'empty_slot', center: '', highlight: '', rim: '', glyph: '', glyphKey: '', startLevel: 0, name: 'Empty' },
  { id: 1, key: 'ball_01_orange', center: '#F67500', highlight: '#F9AE69', rim: '#FE9E03', glyph: '●', glyphKey: 'glyph_dot', startLevel: 1, name: 'Orange' },
  { id: 2, key: 'ball_02_purple', center: '#5C00B2', highlight: '#9F6ACE', rim: '#8B0EF7', glyph: '◆', glyphKey: 'glyph_diamond', startLevel: 2, name: 'Purple' },
  { id: 3, key: 'ball_03_green', center: '#008D00', highlight: '#6CBC71', rim: '#00DD04', glyph: '▲', glyphKey: 'glyph_tri_up', startLevel: 3, name: 'Green' },
  { id: 4, key: 'ball_04_red', center: '#BB0000', highlight: '#D86A6B', rim: '#F70B0C', glyph: '✚', glyphKey: 'glyph_cross', startLevel: 5, name: 'Red' },
  { id: 5, key: 'ball_05_silver', center: '#838383', highlight: '#9A9A9A', rim: '#AFB0AF', glyph: '○', glyphKey: 'glyph_ring', startLevel: 5, name: 'Silver' },
  { id: 6, key: 'ball_06_blue', center: '#0045B4', highlight: '#6F95D1', rim: '#0085F4', glyph: '╱', glyphKey: 'glyph_slash', startLevel: 6, name: 'Blue' },
  { id: 7, key: 'ball_07_yellow', center: '#E1CB00', highlight: '#EADE69', rim: '#F9EA1B', glyph: '★', glyphKey: 'glyph_star', startLevel: 7, name: 'Yellow' },
  { id: 8, key: 'ball_08_cyan', center: '#00B3B3', highlight: '#62CDCC', rim: '#1BF5F2', glyph: '═', glyphKey: 'glyph_eq', startLevel: 9, name: 'Cyan' },
  { id: 9, key: 'ball_09_magenta', center: '#9B0084', highlight: '#C170B5', rim: '#E30BBF', glyph: '♥', glyphKey: 'glyph_heart', startLevel: 20, name: 'Magenta' },
  { id: 10, key: 'ball_10_pink', center: '#F47DE4', highlight: '#F081E0', rim: '#FEA5FA', glyph: '✿', glyphKey: 'glyph_flower', startLevel: 30, name: 'Pink' },
  { id: 11, key: 'ball_11_lavender', center: '#8885ED', highlight: '#9F9EEF', rim: '#C8C4F6', glyph: '■', glyphKey: 'glyph_square', startLevel: 40, name: 'Lavender' },
  { id: 12, key: 'ball_12_pine', center: '#00472E', highlight: '#668D82', rim: '#009540', glyph: '▼', glyphKey: 'glyph_tri_dn', startLevel: 55, name: 'Pine' },
  { id: 13, key: 'ball_13_brown', center: '#5B2409', highlight: '#A88B7D', rim: '#9B3E0F', glyph: '#', glyphKey: 'glyph_hash', startLevel: 99999, name: 'Brown' },
];

// ---------------------------------------------------------------------------
// Board geometry (design spec §5.1, §2.5) — expressed relative to ball diameter D
// ---------------------------------------------------------------------------
export const GEOMETRY = {
  orthoSize: 5.0,
  tubeHeightWU: 4.84,
  tubeWidthWU: 1.28,
  tubeBorderWU: 0.1,
  ballRadiusWU: 0.51,
  ballSpaceWU: 0.06,
  topPosPercent: 0.2,
  topPaddingPercent: 0.3,
  tubeSpaceWU: 0.1,
  avgSpaceCount: 7,
  rowWrapCount: 6,
  specialTubeDeep: 9,
  // viewport envelope formula (design spec §2.5)
  tubeWidthPerD: 1.24,
  tubeHeightPerBall: 1.04,
  tubeHeightPad: 0.35,
  rowGapPerD: 1.3,
  liftClearancePerD: 1.25,
  compactGapPerD: 0.22,
  /** Hover center offset above the tube rim. Chosen so the lifted ball top stays
   * ≤ 1.25·D above the rim and keeps ≥ 0.25·D clearance under an upper row (§5.1). */
  hoverAboveRimPerD: 0.55,
  minRowClearancePerD: 0.25,
  minHitWidthCss: 36.8,
  boardSafeWidthRatio: 0.92,
  padBoardHeightRatio: 0.72,
  compactBallThresholdCss: 24,
};

export const REF_W = 1080;
export const REF_H = 1920;
export const UI_PX = {
  topBar: 172,
  bottomReserve: 240,
  itemButton: 168,
  itemSpacing: 268,
  badge: 64,
  topIcon: 114,
  skip: { w: 147, h: 142 },
  primaryCta: { w: 620, h: 184 },
  toast: { w: 840, h: 96 },
  noMoveTip: { w: 361, h: 126 },
  dialogMaxW: 900,
  padContentMaxCss: 520,
  dialogMaxHRatio: 0.82,
  dialogRadius: 40,
};

// ---------------------------------------------------------------------------
// Timings (VFX spec) — all in ms
// ---------------------------------------------------------------------------
export const TIMING = {
  selectLift: 100,
  selectLiftSlow: 200,
  cancelDrop: 100,
  liftStretch: 40,
  hoverBreathAmpWU: 0.03,
  hoverBreathPeriod: 1400,
  followerRise: 80,
  stagger: 45,
  arc: 120, // MoveSpeed 0.12 s
  drop: 100, // MoveUpSpeed 0.10 s
  landSquash: [25, 30, 25] as const, // 80 ms total
  arcLiftWU: 0.65,
  undoScale: 0.75,
  undoLift: 75,
  undoArc: 90,
  undoDrop: 75,
  undoStagger: 30,
  previewFade: 80,
  boardSpawn: 360,
  boardSpawnTubeStagger: 18,
  ballSpawnStagger: 25,
  ballSpawnDur: 140,
  spawnMax: 520,
  pipeFullGlow: 467,
  corkAppear: 500,
  corkDisappear: 133,
  candleFadeIn: 260,
  candleFire: 350,
  fullEffectDelay: { [FullTubeEffectId.None]: 200, [FullTubeEffectId.Stopper]: 360, [FullTubeEffectId.Candle]: 360 } as Record<string, number>,
  praiseAt: 360, // from landing (580 - 220)
  voiceAt: 400, // 620 - 220
  flyStarsAt: 420, // 640 - 220
  flyStarStagger: 50,
  flyStar: 400,
  pillBounce: 120,
  praise: { inEnd: 160, settleEnd: 240, holdEnd: 660, end: 900, driftPx: 36 },
  praiseReplaceFade: 80,
  settlementDelay: 1400,
  resultEnter: 1250,
  addTubeLayout: 280,
  addTubePop: 320,
  addTubeTotal: 380,
  shuffleScrimFade: 180,
  shuffle: 883,
  shuffleSwingDeg: 12,
  questionFlip: 200,
  curtainOpen: 420,
  iceCrack: 300,
  vineBreak: 480,
  limitVine: [483, 217, 167, 467] as const,
  leafFall: 300,
  magnetPortal: 220,
  magnetTeleport: 360,
  magnetStagger: 70,
  cookieFly: 350,
  cookieOpen: 600,
  paperSlip: 500,
  waterSplash: 533,
  deadlockObserve: 1000,
  tipPop: 233,
  dialogOpen: 233,
  buttonThrottle: 150,
  pendingTimeout: 8000,
  scoreRollMax: 600,
  bgmFade: 600,
  voiceFadeOut: 40,
  sfxDedupe: 35,
  pitchResetGap: 1500,
  handLoop: 667,
  handDisappear: 233,
  chestAppear: 917,
  chestIdle: 1500,
  chestOpen: 2000,
  chestDisappear: 250,
  invalidShake: 160,
  invalidShakeStep: 40,
  invalidShakePx: 4,
  dragCancelPx: 24,
};

export const CAMERA_SHAKE = {
  tubeComplete: { ampWU: 0.025, step: 33, dur: 100 },
  levelWin: { ampWU: 0.035, step: 33, dur: 165 },
};

export const PARTICLES = {
  none: { count: 18, life: 650, speedWU: 3.2, gravityWU: -4.5 },
  stopper: { confetti: 24, stars: 10, spreadDeg: 70, life: 900 },
  candle: { sparks: 14, life: 800 },
  questionStars: 6,
  iceChips: 12,
};

export const POOLS = {
  ConfettiParticlePool: { prealloc: 96, max: 240 },
  SparkleStarPool: { prealloc: 64, max: 160 },
  FlyStarHudPool: { prealloc: 12, max: 24 },
  SfxChannelPool: { prealloc: 8, max: 12 },
  FloatingToastPool: { prealloc: 4, max: 8 },
};

// ---------------------------------------------------------------------------
// Haptics (VFX spec §7.2)
// ---------------------------------------------------------------------------
export type VibrationTiming = 'SelectTube' | 'CancelMove' | 'MoveLand' | 'TubeComplete' | 'LevelWin' | 'InvalidLock';
export const VIBRATION_CONFIG: Record<VibrationTiming, { enabled: number; pattern: number[]; preset: string }> = {
  SelectTube: { enabled: 1, pattern: [8], preset: 'Selection' },
  CancelMove: { enabled: 0, pattern: [6], preset: 'LightImpact' },
  MoveLand: { enabled: 0, pattern: [10], preset: 'LightImpact' },
  TubeComplete: { enabled: 1, pattern: [18, 24, 12], preset: 'MediumImpact' },
  LevelWin: { enabled: 1, pattern: [20, 35, 35], preset: 'Success' },
  InvalidLock: { enabled: 1, pattern: [15, 20, 15], preset: 'Warning' },
};
export const TUBE_DELAYS_S = { none: 0.2, stopper: 0.36, candle: 0.36 };

// ---------------------------------------------------------------------------
// Audio (VFX spec §9)
// ---------------------------------------------------------------------------
export const AUDIO_TIERS = {
  core: { gain: 1.0, channels: 8, dedupeMs: 35 },
  milestone: { gain: 1.0 },
  voice: { gain: 0.9 }, // -1 dB
  bgm: { gain: 0.32 }, // -10 dB
};
export const PITCH_LADDER = { step: 0.045, maxIndex: 7, resetMs: 1500 };
export const pitchForIndex = (i: number): number => 1.0 + Math.min(i, PITCH_LADDER.maxIndex) * PITCH_LADDER.step;

export const SFX_KEYS = [
  'pipe_clk', 'ball', 'btnclk', 'undo', 'add_pipe', 'pipe_success', 'success',
  'collect_coin', 'vine', 'curtain_open', 'ice_crack', 'water_splash', 'limit_vine_break', 'invalid_bump',
] as const;
export type SfxKey = (typeof SFX_KEYS)[number];
export const VOICE_KEYS = ['01_good', '03_amazing', '04_excellent', '05_unbelievable', '06_perfect'] as const;
export type VoiceKey = (typeof VOICE_KEYS)[number];
export const PRAISE_WORDS = ['Good!', 'Amazing!', 'Excellent!', 'Unbelievable!', 'Perfect!'];
export const PRAISE_COLORS = ['#7CF29A', '#5FD0FF', '#FFD84A', '#FF9A3C', '#FF6FD8'];

// ---------------------------------------------------------------------------
// Economy / items / config baselines (design spec §8.1)
// ---------------------------------------------------------------------------
export const ITEMS_CONFIG = { freeUndoPerLevel: 5, initialAddTube: 2, addTubeLimitPerLevel: 2, initialShuffle: 2 };
export const IADS_DEFAULT = { win_count: 5, show_gap_s: 60, rv_offtime: 60, win_gap: 0, show_beforenext: true, game_new: true, game_replay: true };
export const BADS_DEFAULT = { win_count: 1, ram_limited: 0 };
export const POSITIVE_FEEDBACK = { interval_steps: 3, start_step: 8, completion_rate: 0.7 };
export const DAILY_CHALLENGE = { enable: true, start: 15, month_switch: true, bankSize: 840, volumeSize: 420, milestones: [7, 14, 21] };
export const STREAK7 = { start_level: 10, cycle: 7, reward: 'tube', reward_counts: 2, miss_days: 2, restore_days: 3 };
export const WIN_STREAK = { start_level: 10, max: 3, restartWarnSteps: 4 };
export const WHEEL = { start_level: 9, freeSpins: 1, adSpins: 3, weights: [23, 8, 1, 17.5, 15, 17.5, 9, 9] };
export const WHEEL_PRIZES: Array<{ kind: 'coins' | 'undo' | 'addTube' | 'shuffle' | 'skin'; amount: number; label: string }> = [
  { kind: 'coins', amount: 50, label: '50' },
  { kind: 'undo', amount: 3, label: 'Undo ×3' },
  { kind: 'skin', amount: 1, label: 'Rare Skin' },
  { kind: 'coins', amount: 100, label: '100' },
  { kind: 'addTube', amount: 1, label: 'Tube ×1' },
  { kind: 'coins', amount: 150, label: '150' },
  { kind: 'shuffle', amount: 1, label: 'Shuffle ×1' },
  { kind: 'coins', amount: 300, label: '300' },
];
export const LEVEL_COINS = { start_level: 3, target: 4, reward: 60 };
export const COOKIE = { start_level: 10, reward: 30 };
export const QUESTION_CFG = { start: 11, offset: 3 };
export const SPECIFIED_CFG = { start: 5, offset: 5 };
export const DIFFICULTY_ASSIST = { replayMinSteps: 5, replayThreshold: 2, trigger_interval: 300, day_trigger_limit: 1 };
export const SOLVER_BUDGET = 200_000;
export const RATE_CFG = { finish_games: 4, gap_days: 1, last_pop_gap_days: 7 };
export const SKIP_CFG = { start_level: 6 };

// ---------------------------------------------------------------------------
// Leaderboards (dev spec §3.3)
// ---------------------------------------------------------------------------
export const DLB_TIERS = [
  { tier: 'Bronze', dist: [29, 15, 4, 1, 0], L: 15, L_top: 23, chase_count: 1 },
  { tier: 'Silver', dist: [27, 14, 5, 2, 1], L: 25, L_top: 35, chase_count: 1 },
  { tier: 'Gold', dist: [23, 16, 6, 3, 1], L: 35, L_top: 42, chase_count: 1 },
  { tier: 'Platinum', dist: [20, 16, 8, 3, 2], L: 40, L_top: 52, chase_count: 2 },
  { tier: 'Diamond', dist: [17, 16, 10, 4, 2], L: 46, L_top: 60, chase_count: 2 },
  { tier: 'Master', dist: [13, 16, 11, 6, 3], L: 66, L_top: 78, chase_count: 3 },
];
export const DLB_ABILITY = [
  { p: 0.1, min: 4, max: 6 },
  { p: 0.3, min: 6, max: 8 },
  { p: 0.5, min: 8, max: 10 },
  { p: 0.7, min: 10, max: 14 },
  { p: 0.85, min: 14, max: 18 },
];
export const DLB_CFG = { periodMinutes: 30, idle_lead_limit: 4, top_below_probability: 0.9, groupBots: 49 };
export const WLB_CFG = { slots: 56, slotHours: 3, baseWins: 85, randMin: 0.7, randMax: 1.3, promote: 10, demote: 10 };
export const WLB_TIERS = [
  { tier: 'Bronze', coef: 0.5, range: [36.5, 48.5] },
  { tier: 'Silver', coef: 0.6, range: [45, 57] },
  { tier: 'Gold', coef: 0.8, range: [62, 74] },
  { tier: 'Platinum', coef: 1.0, range: [73, 97] },
  { tier: 'Diamond', coef: 1.2, range: [90, 114] },
  { tier: 'Master', coef: 1.4, range: [107, 131] },
];

// ---------------------------------------------------------------------------
// Themes (design spec §3.4) — 6 representative recipes
// ---------------------------------------------------------------------------
export interface ThemeRecipe {
  id: string;
  name: string;
  image: string;
  top: string;
  mid: string;
  bottom: string;
  hud: string; // HUD text color (polarity)
  light: boolean; // light theme => polarity flip + tube inner shade + ball outline
  tubeWall: string;
  /** outer-edge highlight of the 2D outline tube (V2) */
  tubeHi: string;
  topScrim?: string;
}
export const THEME_RECIPES: ThemeRecipe[] = [
  { id: 'midnight', name: 'Midnight Sky', image: 'bg_midnight', top: '#130F3A', mid: '#110E37', bottom: '#0E0C33', hud: '#FFFFFF', light: false, tubeWall: '#7D8DB2', tubeHi: '#99A9CE' },
  { id: 'charcoal', name: 'Classic Charcoal', image: 'bg_charcoal', top: '#363636', mid: '#363636', bottom: '#363636', hud: '#FFFFFF', light: false, tubeWall: '#9A9A9A', tubeHi: '#B8B8B8' },
  { id: 'mint', name: 'Light Mint', image: 'bg_mint', top: '#57C9A3', mid: '#8FE7C3', bottom: '#1A5047', hud: '#191E2D', light: true, tubeWall: '#1D4B43', tubeHi: '#3D7A6C', topScrim: 'rgba(255,255,255,0.22)' },
  { id: 'ocean', name: 'Ocean Twilight', image: 'bg_ocean', top: '#28599E', mid: '#164487', bottom: '#0D2142', hud: '#FFFFFF', light: false, tubeWall: '#82B4E8', tubeHi: '#A8CCF2' },
  { id: 'sunset', name: 'Warm Sunset', image: 'bg_sunset', top: '#D75922', mid: '#E8853F', bottom: '#7C2F26', hud: '#FFFFFF', light: false, tubeWall: '#FFE0C2', tubeHi: '#FFF1E2', topScrim: 'rgba(38,14,10,0.42)' },
  { id: 'aurora', name: 'Aurora Violet', image: 'bg_aurora', top: '#14132E', mid: '#5D52A1', bottom: '#2D275B', hud: '#FFFFFF', light: false, tubeWall: '#A69EE8', tubeHi: '#C4BEF3' },
];

/** V2 tube back-plate (behind balls): dark themes / light mint theme */
export const DARK_THEME_TUBE_SHADE = 'rgba(12, 10, 42, 0.28)';
export const LIGHT_THEME_TUBE_SHADE = 'rgba(18, 36, 48, 0.14)';
export const LIGHT_THEME_BALL_OUTLINE = 'rgba(15, 30, 45, 0.24)';

export const SCRIM = { light: 'rgba(10, 8, 30, 0.45)', modal: 'rgba(10, 8, 30, 0.72)', celebrate: 'rgba(10, 8, 30, 0.85)' };

// ---------------------------------------------------------------------------
// 3D button optics (design spec §3.5)
// ---------------------------------------------------------------------------
export const BUTTON_OPTICS = {
  green: { rim: '#4BB354', upper: '#55D069', body: '#33C25D', lip: '#007933', shadow: 'rgba(1,51,22,0.45)', text: '#FFFFFF', stroke: '#0A5C24' },
  purple: { rim: '#735CE6', upper: '#8987EC', body: '#634FC6', lip: '#403380', shadow: 'rgba(31,19,100,0.45)', text: '#FFFFFF', stroke: '' },
  yellow: { rim: '#FADC00', upper: '#F6C510', body: '#F9CA09', lip: '#906004', shadow: 'rgba(89,58,0,0.45)', text: '#4E2E00', stroke: '' },
  amber: { rim: '#ECB83A', upper: '#EFC94F', body: '#EBB036', lip: '#BF6611', shadow: 'rgba(110,56,4,0.45)', text: '#4A2500', stroke: '' },
  pill: { rim: '#ADC6FF', upper: '#ECF6FD', body: '#E2F0FB', lip: '#74A2D1', shadow: 'rgba(26,43,82,0.30)', text: '#1A2756', stroke: '' },
};
