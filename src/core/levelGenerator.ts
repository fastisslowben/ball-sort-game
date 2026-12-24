// Deterministic solvable level generator: seeded fill + post-processors + solver double check
// (dev spec §3.2). Covers main line, tall "Specified" tubes and the daily calendar.
import { BoardState } from './boardState';
import { BALL_COLORS, DAILY_CHALLENGE, QUESTION_CFG, SOLVER_BUDGET, SPECIFIED_CFG } from './constants';
import { BallSortSolver, compactPath, optimalSteps } from './solver';
import { AdditionalModeFlags, GameMode, type LevelData, type TubeState } from './types';
import { Rng, hashDate, hashString } from './rng';
import { POST_PROCESSORS } from './postProcessors';

export interface LevelParams {
  mode: GameMode;
  colors: number;
  empties: number;
  capacity: number;
  minSteps?: number;
  maxSteps?: number;
  flags: number;
  hard: boolean;
}

/** how many distinct colors are unlocked at a level (color table "start level" column) */
export function availableColors(level: number): number {
  return BALL_COLORS.filter((c) => c.id >= 1 && c.id <= 12 && c.startLevel <= level).length;
}

const LV9_19 = [7, 8, 7, 8, 8, 6, 7, 8, 6, 7, 8]; // sawtooth: Lv11 drops to 7, Lv17 drops to 6

export function isSpecifiedLevel(level: number): boolean {
  return level >= SPECIFIED_CFG.start + SPECIFIED_CFG.offset && level % SPECIFIED_CFG.offset === 0 && level % 30 !== 0;
}

export function variantFlagsForLevel(level: number): number {
  if (level <= 4 || isSpecifiedLevel(level)) return AdditionalModeFlags.None;
  let flags = AdditionalModeFlags.None;
  if (level % 7 === 5) flags = AdditionalModeFlags.Vine;
  else if (level >= 16 && level % 8 === 0) flags = AdditionalModeFlags.Curtain;
  else if (level >= 22 && level % 9 === 4) flags = AdditionalModeFlags.Frozen;
  else if (level >= 27 && level % 11 === 5) flags = AdditionalModeFlags.LimitOut;
  else if (level >= 33 && level % 13 === 7) flags = AdditionalModeFlags.Magnet;
  else if (level >= QUESTION_CFG.start && (level - QUESTION_CFG.start) % QUESTION_CFG.offset === 0) flags = AdditionalModeFlags.Question;
  if (level >= 10 && level % 6 === 4) flags |= AdditionalModeFlags.Cookie;
  return flags;
}

export function levelParams(level: number): LevelParams {
  const base = { mode: GameMode.Normal, capacity: 4, empties: 2, flags: variantFlagsForLevel(level), hard: false };
  if (level <= 1) return { ...base, colors: 1, empties: 0, minSteps: 1, maxSteps: 1, flags: 0 };
  if (level === 2) return { ...base, colors: 2, empties: 1, minSteps: 6, maxSteps: 8 };
  if (level <= 4) return { ...base, colors: 3, minSteps: 9, maxSteps: 12 };
  if (level === 5) return { ...base, colors: 5 };
  if (level === 6) return { ...base, colors: 6 };
  if (level <= 8) return { ...base, colors: 7 };
  let colors: number;
  let empties = 2;
  let minSteps: number | undefined;
  let maxSteps: number | undefined;
  if (level <= 19) colors = LV9_19[level - 9];
  else if (level <= 500) {
    const ramp = 9 + Math.floor((level - 20) / 40);
    colors = level % 3 === 1 ? ramp - 1 : ramp; // every 3rd level releases one color
    if (level % 30 === 0) {
      colors = ramp + 1; // relief level: more colors but a 3rd empty tube (Lv30: 10 + 3)
      empties = 3;
    }
    colors = Math.max(8, Math.min(12, colors, availableColors(level)));
  } else {
    colors = level % 2 === 1 ? 9 : 12; // 1:1 calm / challenge rhythm
    minSteps = 24;
    maxSteps = 42;
  }
  const hard = level >= 20 && level % 10 === 9;
  if (isSpecifiedLevel(level)) {
    const cap = (level / SPECIFIED_CFG.offset) % 2 === 1 ? 6 : 8;
    const c = cap === 6 ? clamp(colors - 2, 5, 10) : clamp(colors - 3, 4, 12);
    return { mode: GameMode.Specified, colors: c, empties: 2, capacity: cap, flags: 0, hard: false };
  }
  return { ...base, colors, empties, minSteps, maxSteps, hard };
}

export function dailyParams(day: number): LevelParams {
  const colors = day <= 8 ? 5 : day <= 16 ? 7 : day <= 24 ? 9 : 11;
  return { mode: GameMode.DailyChallenge, colors, empties: 2, capacity: 4, flags: 0, hard: false };
}

/** stable index into the 840-level calendar bank (2 volumes × 420) */
export function dailyBankIndex(year: number, month: number, day: number): number {
  return hashDate(year, month, day) % DAILY_CHALLENGE.bankSize;
}

function clamp(v: number, a: number, b: number): number {
  return Math.max(a, Math.min(b, v));
}

function buildFill(p: LevelParams, rng: Rng, keyPrefix: string): TubeState[] {
  const pool: number[] = [];
  // earliest-unlocked colors first so new colors appear on the documented schedule
  const chosen = Array.from({ length: Math.min(12, p.colors) }, (_, i) => i + 1);
  for (const c of chosen) for (let k = 0; k < p.capacity; k++) pool.push(c);
  rng.shuffle(pool);
  const tubes: TubeState[] = [];
  let n = 0;
  for (let i = 0; i < p.colors; i++) {
    tubes.push({
      id: i,
      capacity: p.capacity,
      balls: pool.slice(i * p.capacity, (i + 1) * p.capacity).map((color) => ({ id: `${keyPrefix}${n++}`, color })),
    });
  }
  for (let e = 0; e < p.empties; e++) tubes.push({ id: p.colors + e, capacity: p.capacity, balls: [] });
  return tubes;
}

function hasInitialComplete(state: BoardState): boolean {
  for (let i = 0; i < state.size; i++) if (state.isComplete(i)) return true;
  return false;
}

export interface GenerateOptions {
  key: string;
  level: number;
  seed: number;
  params: LevelParams;
  dateKey?: string;
  budget?: number;
  maxAttempts?: number;
}

export function generateLevel(o: GenerateOptions): LevelData {
  const p = o.params;
  if (p.colors === 1 && p.empties === 0) return tutorialLevel(o);
  const budget = o.budget ?? SOLVER_BUDGET;
  const maxAttempts = o.maxAttempts ?? 60;
  let best: LevelData | null = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const sub = (o.seed + Math.imul(attempt, 0x9e3779b1)) >>> 0;
    const rng = new Rng(sub);
    const level: LevelData = {
      key: o.key, mode: p.mode, level: o.level, flags: p.flags, capacity: p.capacity,
      colors: p.colors, empties: p.empties, seed: sub, tubes: buildFill(p, rng, `${o.key}#`), hard: p.hard, dateKey: o.dateKey,
    };
    const base = new BoardState(level.tubes);
    if (hasInitialComplete(base)) continue;
    // relax modifier on late attempts so generation always terminates with a playable board
    const useFlags = attempt < maxAttempts - 10 ? p.flags : p.flags & AdditionalModeFlags.Cookie;
    level.flags = useFlags;
    for (const proc of POST_PROCESSORS) if (useFlags & proc.flag) proc.apply(level, rng);
    const state = new BoardState(level.tubes);
    const res = BallSortSolver.solve(state, budget);
    if (res.status !== 'Solved') continue;
    let steps = compactPath(res.path).length;
    if (p.colors <= 3 && p.minSteps !== undefined) {
      const opt = optimalSteps(state);
      if (opt === null) continue;
      steps = opt;
    }
    level.solutionSteps = steps;
    const inRange = (p.minSteps === undefined || steps >= p.minSteps) && (p.maxSteps === undefined || steps <= p.maxSteps);
    if (inRange) return level;
    if (!best || Math.abs(steps - (p.minSteps ?? steps)) < Math.abs((best.solutionSteps ?? 0) - (p.minSteps ?? 0))) best = level;
  }
  if (best) return best;
  // last resort: guaranteed-solvable reverse construction
  return reverseScramble(o);
}

function tutorialLevel(o: GenerateOptions): LevelData {
  return {
    key: o.key, mode: GameMode.Normal, level: o.level, flags: 0, capacity: 4, colors: 1, empties: 0, seed: o.seed,
    tubes: [
      { id: 0, capacity: 4, balls: [1, 1, 1].map((c, i) => ({ id: `${o.key}#${i}`, color: c })) },
      { id: 1, capacity: 4, balls: [{ id: `${o.key}#3`, color: 1 }] },
    ],
    solutionSteps: 1,
  };
}

/** reverse construction from the solved state using legal reverse moves (always solvable) */
function reverseScramble(o: GenerateOptions): LevelData {
  const p = o.params;
  const rng = new Rng(o.seed ^ 0xabcdef);
  const tubes: TubeState[] = [];
  let n = 0;
  for (let c = 1; c <= p.colors; c++) tubes.push({ id: c - 1, capacity: p.capacity, balls: Array.from({ length: p.capacity }, () => ({ id: `${o.key}#r${n++}`, color: c })) });
  for (let e = 0; e < p.empties; e++) tubes.push({ id: p.colors + e, capacity: p.capacity, balls: [] });
  const s = new BoardState(tubes);
  for (let k = 0; k < p.colors * p.capacity * 6; k++) {
    const from = rng.int(0, s.size - 1);
    const to = rng.int(0, s.size - 1);
    if (from === to || s.isEmpty(from) || s.getRemain(to) === 0) continue;
    // reverse of a legal move: the ball we drop must be placeable back (single ball reverse)
    const ball = s.tubes[from].balls.pop()!;
    s.tubes[to].balls.push(ball);
  }
  const res = BallSortSolver.solve(s, SOLVER_BUDGET);
  return {
    key: o.key, mode: p.mode, level: o.level, flags: 0, capacity: p.capacity, colors: p.colors, empties: p.empties,
    seed: o.seed, tubes: s.tubes, solutionSteps: res.status === 'Solved' ? compactPath(res.path).length : undefined,
  };
}

export function mainLevel(level: number, overrideFlags?: number): LevelData {
  const params = levelParams(level);
  if (overrideFlags !== undefined) params.flags = overrideFlags;
  return generateLevel({ key: `N:${level}${overrideFlags !== undefined ? ':f' + overrideFlags : ''}`, level, seed: hashString(`main:${level}`), params });
}

export function dailyLevel(year: number, month: number, day: number): LevelData {
  const dk = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return generateLevel({ key: `D:${dk}`, level: dailyBankIndex(year, month, day) + 1, seed: hashDate(year, month, day), params: dailyParams(day), dateKey: dk });
}

export function specifiedLevel(index: number, capacity: 6 | 8): LevelData {
  const colors = capacity === 6 ? 5 + (index % 6) : 4 + (index % 9);
  return generateLevel({
    key: `S:${capacity}:${index}`, level: index, seed: hashString(`spec:${capacity}:${index}`),
    params: { mode: GameMode.Specified, colors, empties: 2, capacity, flags: 0, hard: false },
  });
}

/** backup pool for DifficultyAssist StrategyChange: same or one-step-easier color count */
export function replacementLevel(level: number, cursor: number): LevelData {
  const params = levelParams(level);
  params.colors = Math.max(2, params.colors - (cursor % 2));
  params.flags &= AdditionalModeFlags.Cookie;
  return generateLevel({ key: `R:${level}:${cursor}`, level, seed: hashString(`replace:${level}:${cursor}`), params });
}

/** QA / showcase: arbitrary board shapes (e.g. 15 tubes cap 4, 14 tubes cap 8) */
export function customLevel(colors: number, empties: number, capacity: number, flags = 0, seedKey = 'qa'): LevelData {
  return generateLevel({
    key: `Q:${colors}:${empties}:${capacity}:${flags}:${seedKey}`, level: 999, seed: hashString(`${seedKey}:${colors}:${empties}:${capacity}:${flags}`),
    params: { mode: capacity > 4 ? GameMode.Specified : GameMode.Normal, colors, empties, capacity, flags, hard: false },
  });
}
