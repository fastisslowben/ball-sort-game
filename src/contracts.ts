export enum GameMode {
  Normal = 1,
  Specified = 2,
  DailyChallenge = 3,
  SpecialWater = 4,
}
export enum Flags {
  None = 0,
  Question = 1,
  Vine = 2,
  Curtain = 4,
  Frozen = 8,
  Cookie = 16,
  LimitOut = 32,
  Magnet = 64,
}
export interface Ball {
  id: string
  color: number
  hidden?: boolean
  ice?: number
  magnet?: boolean
}
export interface Tube {
  partial?: boolean
  balls: Ball[]
  capacity: number
  vine?: boolean
  curtain?: boolean
  limit?: number
}
export interface Board {
  tubes: Tube[]
  flags: number
  cookie?: number
}
export interface RecordStep {
  kind: 'move' | 'shuffle' | 'magnet'
  fromTube: number
  toTube: number
  count: number
  colorId: number
  before: Board
  after: Board
  revealedQuestionBallIds: string[]
  thawedFrozenDeltas: Array<{ ballId: string; prevIce: number }>
  unlockedVineTubeIds: number[]
  unlockedCurtainTubeIds: number[]
  limitOutTubeId?: number
  wasTargetCompletedAfter: boolean
  shuffleSnapshot?: { tubeIndex: number; prevUnfrozenOrder: Ball[] }
  magnetSnapshot?: Array<{ ballId: string; fromTube: number; fromSlot: number }>
}
export interface Solution {
  status: 'Solvable' | 'BudgetExceeded' | 'ExhaustedUnsolvable' | 'ZeroLegalMoves'
  path: Array<{ from: number; to: number }>
  nodes: number
}
export interface LevelRequest {
  level: number
  mode: GameMode
  day?: string
  flags?: number
  depth?: 4 | 6 | 8
  seed?: number
  colors?: number
  empty?: number
  magnet?: boolean
}
export interface Skins {
  tube: string
  ball: string
  theme: string
  effect: string
}
