// Single-source-of-truth enums, data models and save schema (dev spec §2).

export enum GameMode {
  Normal = 1, // main line classic (cap 4, all variants)
  Specified = 2, // tall tubes (6 / 8 capacity)
  DailyChallenge = 3, // calendar challenge
  SpecialWater = 4, // liquid skin mode (shares rule kernel)
}

export enum AdditionalModeFlags {
  None = 0,
  Question = 1 << 0,
  Vine = 1 << 1,
  Curtain = 1 << 2,
  Frozen = 1 << 3,
  Cookie = 1 << 4,
  LimitOut = 1 << 5,
  Magnet = 1 << 6,
}

export enum FullTubeEffectId {
  None = 'EFFECT_none',
  Stopper = 'EFFECT_stopper',
  Candle = 'EFFECT_candle',
}

export enum LeaderboardTier {
  Bronze = 'Bronze_1',
  Silver = 'Silver_1',
  Gold = 'Gold_1',
  Platinum = 'Platinum_1',
  Diamond = 'Diamond_1',
  Master = 'Master_1',
}

export interface BallInstance {
  id: string;
  color: number; // ColorID 1..13 (0 = empty slot, never stored)
  hidden?: boolean; // question-mark ball currently masked
  ice?: number; // remaining frozen layers (0/undefined = free)
  magnet?: boolean; // magnet ball marker
}

/** balls[0] is the BOTTOM of the tube, balls[length-1] is the TOP (dev spec §2.2). */
export interface TubeState {
  id: number;
  capacity: number;
  balls: BallInstance[];
  curtain?: boolean; // covered by curtain: not selectable, not importable
  vine?: boolean; // vine locked: no in / out
  limitOut?: number; // remaining allowed export moves (undefined = unlimited)
  temp?: boolean; // tube added by item / assist
}

export interface LevelData {
  key: string; // unique level key (e.g. "N:12", "D:2026-12-24")
  mode: GameMode;
  level: number;
  flags: number; // AdditionalModeFlags bitmask
  capacity: number;
  colors: number;
  empties: number;
  seed: number;
  tubes: TubeState[];
  hard?: boolean;
  cookieColor?: number;
  solutionSteps?: number;
  dateKey?: string;
}

export interface Move {
  from: number;
  to: number;
  count: number;
}

export interface ScoredMove extends Move {
  score: number;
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
  /** tubes that became complete as a consequence of this step */
  completedTubes: number[];
}

export type SolveStatus = 'Solved' | 'BudgetExceeded' | 'ExhaustedUnsolvable' | 'ZeroLegalMoves';

export interface SolveResult {
  status: SolveStatus;
  path: Move[];
  nodes: number;
}

export type SettingKey = 'sound' | 'music' | 'vibration' | 'colorblind' | 'autoImport' | 'slowMode';

export interface Settings {
  sound: boolean;
  music: boolean;
  vibration: boolean;
  colorblind: boolean;
  autoImport: boolean;
  slowMode: boolean;
}

export interface SkinSelection {
  tube: string;
  ball: string;
  theme: string;
  effect: FullTubeEffectId;
}

export interface Streak7State {
  days: number; // 0..7 consecutive days in current cycle
  lastDate: string | null; // last check-in YYYY-MM-DD
  totalCycles: number;
}

export interface WinStreakState {
  progress: number; // 0..3
  magnetArmed: boolean; // next level starts with magnet ball
}

export interface DifficultyAssistState {
  replayCount: number;
  lastTriggerTs: number;
  dayKey: string;
  dayCount: number;
  triggeredLevelKeys: string[];
  /** migrated from legacy single-track `wholeTubeState` */
  wholeTubeGranted: number;
  replacePoolCursor: number;
  inheritAddTubeDepth: number;
}

export interface DlbBot {
  name: string;
  ability: number; // 1..5 (R1..R5)
  score: number;
  chaser: boolean;
}

export interface DailyLeaderboardState {
  dateKey: string;
  tierIndex: number; // 0..5
  playerScore: number;
  bots: DlbBot[];
  lastSimTs: number;
  lastPlayerActiveTs: number;
  claimed: boolean;
}

export interface WeeklyBot {
  name: string;
  target: number;
}

export interface WeeklyLeaderboardState {
  weekKey: string;
  tierIndex: number;
  playerWins: number;
  bots: WeeklyBot[];
  lastSettledWeek: string | null;
  pendingReward: { rank: number; coins: number; tubes: number; tierChange: number } | null;
}

export interface AdsState {
  removeAds: boolean;
  lastInterstitialTs: number; // ms epoch, 0 = never
  lastRewardedTs: number;
  winsSinceInterstitial: number;
}

export interface SaveDataV3 {
  schemaVersion: 3;
  coins: number;
  level: number; // next main-line level to play
  mainWins: number; // total main-line wins
  items: { undo: number; shuffle: number; addTube: number };
  settings: Settings;
  userManualOverrides: Record<string, boolean>;
  skins: SkinSelection & { unlocked: string[] };
  dailyChallenge: { completed: Record<string, true>; claimedMilestones: string[] };
  streak7: Streak7State;
  winStreak: WinStreakState;
  wheel: { dateKey: string; freeUsed: boolean; adSpins: number };
  levelCoins: { progress: number; target: number };
  difficultyAssistState: DifficultyAssistState;
  dlb: DailyLeaderboardState | null;
  wlb: WeeklyLeaderboardState | null;
  ads: AdsState;
  claimedSessionIds: string[];
  cookiesCollected: string[];
  tutorialDone: boolean;
}
