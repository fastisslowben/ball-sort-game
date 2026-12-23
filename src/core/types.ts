export enum GameMode {
  Normal = 1,          // Mainline classic (4-ball capacity, with progressive variants)
  Specified = 2,       // Tall special tubes (6-ball / 8-ball capacity)
  DailyChallenge = 3,  // Daily calendar challenge
  SpecialWater = 4,    // Liquid water ball visual skin mode (shared core rules)
}

export enum AdditionalModeFlags {
  None      = 0,
  Question  = 1 << 0,  // Hidden mystery ball (?)
  Vine      = 1 << 1,  // Vine-locked tube
  Curtain   = 1 << 2,  // Velvet curtain covered tube
  Frozen    = 1 << 3,  // Frozen ice-encased ball
  Cookie    = 1 << 4,  // Fortune cookie collection
  LimitOut  = 1 << 5,  // Limited exit count tube
  Magnet    = 1 << 6,  // Magnet cross-tube teleport
}

export enum FullTubeEffectId {
  None    = 'EFFECT_none',
  Stopper = 'EFFECT_stopper',
  Candle  = 'EFFECT_candle',
}

export enum LeaderboardTier {
  Bronze   = 'Bronze_1',
  Silver   = 'Silver_1',
  Gold     = 'Gold_1',
  Platinum = 'Platinum_1',
  Diamond  = 'Diamond_1',
  Master   = 'Master_1',
}

export type ThemePolarity = 'dark' | 'light';

export interface BallColorSpec {
  id: number;
  name: string;
  assetKey: string;
  hex: string;
  highlightHex: string;
  rimHex: string;
  glyphKey: string;
  glyphChar: string;
  startLevel: number;
}

export interface BallInstance {
  id: string;
  colorId: number;
  isHidden: boolean;        // Question mode: hidden '?' until exposed on top
  iceLayers: number;        // Frozen mode: 0 = unfrozen, 1..2 = frozen layers
  isMagnet: boolean;        // Magnet mode: triggers cross-tube pull on valid landing
}

export interface TubeState {
  index: number;
  capacity: number;
  balls: BallInstance[];    // index 0 = bottom, balls.length - 1 = top
  isCurtainClosed: boolean; // Curtain mode: opens on any tube completion
  vineLocks: number;        // Vine mode: >0 locked, decrements on tube completion
  limitOutRemaining: number | null; // LimitOut mode: null = unlimited, >=0 remaining exits
  isInitialCompleted: boolean;      // Excluded from combo praise if pre-completed
  isCompleted: boolean;             // Full single-color & sealed
  isTempExtra: boolean;             // Added via AddTube prop or DifficultyAssist
}

export interface RecordStep {
  kind: 'move' | 'shuffle' | 'magnet';
  fromTube: number;
  toTube: number;
  count: number;
  colorId: number;
  revealedQuestionBallIds: string[];
  thawedFrozenDeltas: Array<{ ballId: string; prevIce: number }>;
  unlockedVineTubeIds: number[];
  unlockedCurtainTubeIds: number[];
  limitOutTubeId?: number;
  wasTargetCompletedAfter: boolean;
  shuffleSnapshot?: {
    tubeIndex: number;
    prevUnfrozenOrder: BallInstance[];
  };
  magnetSnapshot?: Array<{
    ballId: string;
    fromTube: number;
    fromSlot: number;
  }>;
}

export interface MoveCandidate {
  from: number;
  to: number;
  moveCount: number;
  score: number;
}

export type SolveStatus =
  | 'Solved'
  | 'ZeroLegalMoves'
  | 'ExhaustedUnsolvable'
  | 'BudgetExceeded';

export interface SolveResult {
  status: SolveStatus;
  solvable: boolean;
  moves: MoveCandidate[];
  visitedNodes: number;
}

export interface LevelConfig {
  levelId: number;
  mode: GameMode;
  capacity: number;
  colorCount: number;
  emptyTubes: number;
  flags: number;            // bitmask of AdditionalModeFlags
  isHard: boolean;
  seed: number;
  dailyDateKey?: string;    // YYYY-MM-DD for DailyChallenge
  cookieColorId?: number;   // Bound color for FortuneCookie
  initialTubes: TubeState[];
  optimalSteps: number;
}

export type NoMoveStrategy = 'Breath' | 'Tip' | 'FullScreen';

export interface ThemeBackgroundSpec {
  id: string;
  name: string;
  image: string;
  topHex: string;
  midHex: string;
  bottomHex: string;
  polarity: ThemePolarity;
  tubeWallHex: string;
  needsTopScrim: boolean;
  unlockType: 'free' | 'level' | 'coins' | 'ad';
  unlockValue: number;
}

export interface TubeSkinSpec {
  id: string;
  name: string;
  image: string;
  unlockType: 'free' | 'level' | 'coins' | 'ad';
  unlockValue: number;
}

export interface BallSkinSpec {
  id: string;
  name: string;
  image: string;
  style: 'glossy' | 'gem' | 'pearl' | 'water';
  unlockType: 'free' | 'level' | 'coins' | 'ad';
  unlockValue: number;
}

export interface FullEffectSpec {
  id: FullTubeEffectId;
  name: string;
  vibrationDelayMs: number;
  unlockType: 'free' | 'coins' | 'ad';
  unlockValue: number;
}

export interface SettingsState {
  soundEnabled: boolean;
  bgmEnabled: boolean;
  vibrationEnabled: boolean;
  colorblindGlyphs: boolean;
  autoImport: boolean;
  slowMode: boolean;
}

export interface IadsConfigV2 {
  winCount: number;         // default 5
  showGapS: number;         // default 60
  rvOfftime: number;        // default 60
  winGap: number;           // default 0
  showBeforeNext: boolean;
  gameNew: boolean;
  gameReplay: boolean;
}

export interface BadsConfig {
  winCount: number;         // default 1
  ramLimited: number;       // default 0
}

export type MockAdBehavior = 'success' | 'cancel' | 'fail';

export interface DailyStreakState {
  currentStreak: number;
  lastClaimDate: string | null; // YYYY-MM-DD
  missedDays: number;
  totalCompletedDays: number;
  canRestore: boolean;
  chestReady: boolean;
}

export interface WinningStreakState {
  progress: number;             // 0..3
  magnetActiveForNext: boolean;
}

export interface DifficultyAssistState {
  levelId: number;
  replayCount: number;
  lastTriggerTimeMs: number;
  dailyTriggerDate: string;
  dailyTriggerCount: number;
  triggeredThisLevel: boolean;
  replacePoolCursor: number;
  inheritedExtraTubes: number;
}

export interface LeaderboardBot {
  id: string;
  name: string;
  rankGroup: number;        // 1..5 (R1..R5)
  score: number;
  isPlayer?: boolean;
}

export interface LeaderboardState {
  tier: LeaderboardTier;
  dailyDateKey: string;
  dailyScore: number;
  dailyLastTickMs: number;
  dailyIdleCycles: number;
  dailyBots: LeaderboardBot[];
  dailyClaimedDate: string | null;
  weeklyKey: string;
  weeklyScore: number;
  weeklySlotIndex: number;
  weeklyBots: LeaderboardBot[];
  weeklyClaimedKey: string | null;
}

export interface FortuneWheelSlice {
  id: string;
  label: string;
  weight: number;           // percentage, sums to 100
  rewardType: 'coins' | 'undo' | 'addTube' | 'shuffle' | 'skin';
  amount: number;
  color: string;
}

export interface ActiveLevelSnapshot {
  levelId: number;
  mode: GameMode;
  dailyDateKey?: string;
  flags: number;
  capacity: number;
  tubes: TubeState[];
  undoStack: RecordStep[];
  undoRemaining: number;
  extraTubesAdded: number;
  startedSteps: number;
  elapsedMs: number;
  cookieCollected: boolean;
  cookieColorId?: number;
  levelSessionId: string;
}

export interface SaveData {
  schemaVersion: number;
  currentLevel: number;
  totalWins: number;
  coins: number;
  levelCoinProgress: number;
  addTubeStock: number;
  shuffleStock: number;
  removeAds: boolean;
  settings: SettingsState;
  userManualOverrides: Record<string, boolean>;
  selectedThemeBg: string;
  selectedTubeSkin: string;
  selectedBallSkin: string;
  selectedFullEffect: FullTubeEffectId;
  unlockedThemeBgs: string[];
  unlockedTubeSkins: string[];
  unlockedBallSkins: string[];
  unlockedFullEffects: FullTubeEffectId[];
  dailyCompletedDates: string[]; // YYYY-MM-DD
  dailyStreak: DailyStreakState;
  winningStreak: WinningStreakState;
  difficultyAssist: DifficultyAssistState;
  leaderboard: LeaderboardState;
  fortuneWheelLastLevel: number;
  fortuneWheelSpinsToday: number;
  fortuneWheelDateKey: string;
  collectedCookies: number;
  claimedSessionIds: string[];
  lastInterstitialTimeMs: number;
  lastRewardedVideoTimeMs: number;
  winsSinceLastInterstitial: number;
  activeLevel: ActiveLevelSnapshot | null;
}

export interface TubeGeometry {
  index: number;
  row: number;
  col: number;
  x: number;         // center X in CSS px
  y: number;         // center Y in CSS px
  width: number;     // visible tube outer width in CSS px
  height: number;    // visible tube outer height in CSS px
  hitLeft: number;   // expanded touch hitbox left
  hitRight: number;  // expanded touch hitbox right
  hitTop: number;    // expanded touch hitbox top
  hitBottom: number; // expanded touch hitbox bottom
  ballDiameter: number;
  ballSpace: number;
  liftY: number;     // Y position of lifted top ball center
  topY: number;      // tube rim Y
  bottomY: number;   // tube bottom Y
  capacity: number;
}

export interface BoardLayoutMetrics {
  viewportWidth: number;
  viewportHeight: number;
  uiScale: number;
  isPadLayout: boolean;
  topBarHeight: number;
  bottomReserveHeight: number;
  toolbarHeight: number;
  boardTop: number;
  boardBottom: number;
  boardLeft: number;
  boardRight: number;
  ballDiameter: number;
  tubeWidth: number;
  tubeHeight: number;
  minHorizontalGap: number;
  liftClearance: number;
  effectiveHitWidth: number;
  extremeFallbackApplied: boolean;
  tubes: TubeGeometry[];
}
