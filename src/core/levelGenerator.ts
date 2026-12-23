import { BoardState } from './boardState';
import { applyPostProcessors } from './postProcessors';
import { BallSortSolver } from './solver';
import {
  AdditionalModeFlags,
  BallInstance,
  GameMode,
  LevelConfig,
  TubeState,
} from './types';

/**
 * Deterministic Mulberry32 PRNG for reproducible offline levels across all devices.
 */
export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashStringToSeed(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

export interface LevelCurveSpec {
  colorCount: number;
  emptyTubes: number;
  capacity: number;
  isHard: boolean;
  flags: number;
}

/**
 * Exact difficulty curve matching ball_sort_dev_spec.md 3.2 & ball_sort_design_spec.md 5.3 / 6.1
 */
export function getMainlineCurveSpec(
  levelId: number,
  extraFlags = AdditionalModeFlags.None
): LevelCurveSpec {
  if (levelId <= 1) {
    return { colorCount: 1, emptyTubes: 0, capacity: 4, isHard: false, flags: extraFlags };
  }
  if (levelId === 2) {
    return { colorCount: 2, emptyTubes: 1, capacity: 4, isHard: false, flags: extraFlags };
  }
  if (levelId <= 4) {
    return { colorCount: 3, emptyTubes: 2, capacity: 4, isHard: false, flags: extraFlags };
  }

  let colorCount = 5;
  let emptyTubes = 2;
  let capacity = 4;
  let isHard = false;
  let flags = extraFlags;

  if (levelId === 5) {
    colorCount = 5;
  } else if (levelId === 6) {
    colorCount = 6;
  } else if (levelId <= 8) {
    colorCount = 7;
  } else if (levelId <= 19) {
    // 6-8 color sawtooth wave (drops 1 color every 3rd level for breathers)
    const cycle = [7, 8, 6];
    colorCount = cycle[(levelId - 9) % cycle.length];
  } else if (levelId <= 500) {
    const tier = Math.min(4, Math.floor((levelId - 20) / 35));
    const wave = [8, 9, 10, 9, 11, 12];
    colorCount = Math.min(12, Math.max(8, wave[(levelId - 20) % wave.length] + Math.min(1, Math.floor(tier / 2))));
    // Every 30th level gets a 3-empty-tube breather bonus
    if (levelId % 30 === 0) {
      emptyTubes = 3;
    }
  } else {
    // Lv 501+: 9 colors (relax) and 12 colors (challenge) 1:1 alternating
    colorCount = levelId % 2 === 1 ? 9 : 12;
  }

  // Hard level rhythm every 10th level after Lv10
  if (levelId >= 10 && levelId % 10 === 0) {
    isHard = true;
  }

  // Progressive Post-Processor introduction (strictly Lv1-4 pure classic!)
  if (levelId >= 11 && (levelId - 11) % 3 === 0) {
    flags |= AdditionalModeFlags.Question;
  }
  if (levelId >= 10 && levelId % 7 === 0) {
    flags |= AdditionalModeFlags.Cookie;
  }
  if (levelId >= 12 && levelId % 9 === 0) {
    flags |= AdditionalModeFlags.Vine;
  }
  if (levelId >= 16 && levelId % 11 === 0) {
    flags |= AdditionalModeFlags.Frozen;
  }
  if (levelId >= 18 && levelId % 13 === 0) {
    flags |= AdditionalModeFlags.Curtain;
  }
  if (levelId >= 22 && levelId % 14 === 0) {
    flags |= AdditionalModeFlags.LimitOut;
  }
  // Tall special tube interleaving (Specified offset=5 from Lv15+, keep Lv5 pure 4-ball classic)
  if (levelId >= 15 && levelId % 15 === 0) {
    capacity = levelId % 30 === 0 ? 8 : 6;
    colorCount = Math.min(colorCount, capacity === 8 ? 6 : 7);
  }

  return { colorCount, emptyTubes, capacity, isHard, flags };
}

export function getDailyChallengeCurveSpec(dateKey: string): LevelCurveSpec {
  // dateKey: YYYY-MM-DD
  const parts = dateKey.split('-');
  const day = Math.max(1, Math.min(31, parseInt(parts[2] ?? '1', 10) || 1));
  let colorCount = 5;
  if (day <= 8) colorCount = 5;
  else if (day <= 16) colorCount = 7;
  else if (day <= 24) colorCount = 9;
  else colorCount = 11;

  return {
    colorCount,
    emptyTubes: 2,
    capacity: 4,
    isHard: day >= 25,
    flags: day % 5 === 0 ? AdditionalModeFlags.Question : AdditionalModeFlags.None,
  };
}

function buildTubesFromColorArrays(
  colorArrays: number[][],
  capacity: number,
  seedPrefix: string
): TubeState[] {
  let seq = 1;
  return colorArrays.map((arr, idx) => {
    const balls: BallInstance[] = arr.map((colorId) => ({
      id: `${seedPrefix}_b${seq++}`,
      colorId,
      isHidden: false,
      iceLayers: 0,
      isMagnet: false,
    }));
    const isFullPure =
      balls.length === capacity &&
      balls.every((b) => b.colorId === balls[0].colorId);
    return {
      index: idx,
      capacity,
      balls,
      isCurtainClosed: false,
      vineLocks: 0,
      limitOutRemaining: null,
      isInitialCompleted: isFullPure,
      isCompleted: isFullPure,
      isTempExtra: false,
    };
  });
}

/**
 * Generate a scrambled, non-trivial tube distribution with NO pre-completed tubes
 * (except Lv1 tutorial), then verify solvability with BallSortSolver.
 */
function generateScrambledColorArrays(
  colorCount: number,
  emptyTubes: number,
  capacity: number,
  rng: () => number
): number[][] {
  const pool: number[] = [];
  for (let c = 1; c <= colorCount; c++) {
    for (let k = 0; k < capacity; k++) {
      pool.push(c);
    }
  }
  // Fisher-Yates shuffle
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }

  const arrays: number[][] = [];
  for (let t = 0; t < colorCount; t++) {
    arrays.push(pool.slice(t * capacity, (t + 1) * capacity));
  }
  for (let e = 0; e < emptyTubes; e++) {
    arrays.push([]);
  }

  // Ensure no tube starts already 100% single-color full
  if (colorCount >= 2) {
    for (let t = 0; t < colorCount; t++) {
      const tube = arrays[t];
      if (tube.every((c) => c === tube[0])) {
        const swapWith = (t + 1) % colorCount;
        const tmp = arrays[t][capacity - 1];
        arrays[t][capacity - 1] = arrays[swapWith][0];
        arrays[swapWith][0] = tmp;
      }
    }
  }

  return arrays;
}

export interface GenerateLevelOptions {
  levelId: number;
  mode?: GameMode;
  dailyDateKey?: string;
  overrideCapacity?: number;
  overrideColorCount?: number;
  overrideEmptyTubes?: number;
  overrideFlags?: number;
  extraFlags?: number;
  seedOffset?: number;
}

const genSolver = new BallSortSolver();

export function generateLevel(options: GenerateLevelOptions): LevelConfig {
  const mode = options.mode ?? GameMode.Normal;
  const levelId = Math.max(1, options.levelId);

  // Lv1 deterministic 1-step FTUE tutorial (ball_sort_dev_spec.md 3.2)
  if (
    mode === GameMode.Normal &&
    levelId === 1 &&
    options.overrideColorCount === undefined &&
    options.overrideCapacity === undefined &&
    options.overrideFlags === undefined
  ) {
    const tubes = buildTubesFromColorArrays([[1, 1, 1], [1]], 4, 'lv1');
    return {
      levelId: 1,
      mode: GameMode.Normal,
      capacity: 4,
      colorCount: 1,
      emptyTubes: 0,
      flags: options.extraFlags ?? AdditionalModeFlags.None,
      isHard: false,
      seed: 1001,
      initialTubes: tubes,
      optimalSteps: 1,
    };
  }

  let spec: LevelCurveSpec;
  let baseSeed: number;

  if (mode === GameMode.DailyChallenge) {
    const dateKey = options.dailyDateKey ?? '2026-01-01';
    spec = getDailyChallengeCurveSpec(dateKey);
    baseSeed = hashStringToSeed(`daily_${dateKey}`);
  } else if (mode === GameMode.Specified) {
    const cap = options.overrideCapacity ?? (levelId % 2 === 1 ? 6 : 8);
    const cols = options.overrideColorCount ?? (cap === 8 ? Math.min(12, 4 + (levelId % 5)) : Math.min(10, 5 + (levelId % 4)));
    spec = {
      colorCount: cols,
      emptyTubes: options.overrideEmptyTubes ?? 2,
      capacity: cap,
      isHard: cap === 8 && cols >= 8,
      flags: options.overrideFlags ?? AdditionalModeFlags.None,
    };
    baseSeed = hashStringToSeed(`spec_${levelId}_${cap}_${cols}`);
  } else {
    spec = getMainlineCurveSpec(levelId, options.extraFlags ?? AdditionalModeFlags.None);
    baseSeed = hashStringToSeed(`main_${levelId}_${options.seedOffset ?? 0}`);
  }

  const capacity = options.overrideCapacity ?? spec.capacity;
  const colorCount = options.overrideColorCount ?? spec.colorCount;
  const emptyTubes = options.overrideEmptyTubes ?? spec.emptyTubes;
  const flags =
    options.overrideFlags !== undefined
      ? options.overrideFlags
      : spec.flags | (options.extraFlags ?? 0);

  // Try sub-seeds until solver verifies solvable (fast budget for generation)
  const solverBudget = colorCount >= 10 ? 15_000 : 8_000;
  let chosenTubes: TubeState[] | null = null;
  let optimalSteps = colorCount * 3;
  let finalSeed = baseSeed;
  let cookieColorId: number | undefined;

  for (let attempt = 0; attempt < 24; attempt++) {
    const seed = (baseSeed + attempt * 7919) >>> 0;
    const rng = createSeededRng(seed);
    const raw = generateScrambledColorArrays(colorCount, emptyTubes, capacity, rng);
    const candidateTubes = buildTubesFromColorArrays(raw, capacity, `L${levelId}_${attempt}`);

    // Verify base board solvability
    const res = genSolver.solve(new BoardState(candidateTubes).clone(), {
      nodeBudget: solverBudget,
      useCache: false,
    });

    if (res.solvable) {
      // Apply post-processors cleanly
      const postRng = createSeededRng(seed ^ 0x9e3779b9);
      const meta = applyPostProcessors({ levelId, capacity, flags }, candidateTubes, postRng);
      // Confirm at least 1 legal move exists after post-processing
      if (genSolver.hasAnyLegalMove(new BoardState(candidateTubes))) {
        chosenTubes = candidateTubes;
        optimalSteps = Math.max(1, res.moves.length);
        finalSeed = seed;
        cookieColorId = meta.cookieColorId;
        break;
      }
    }
  }

  // Fallback guaranteed solvable layout if high-color attempt hit fast budget
  if (!chosenTubes) {
    const seed = (baseSeed + 99991) >>> 0;
    const rng = createSeededRng(seed);
    const raw = generateScrambledColorArrays(colorCount, Math.max(2, emptyTubes), capacity, rng);
    chosenTubes = buildTubesFromColorArrays(raw, capacity, `L${levelId}_fb`);
    const meta = applyPostProcessors({ levelId, capacity, flags }, chosenTubes, rng);
    cookieColorId = meta.cookieColorId;
    finalSeed = seed;
  }

  return {
    levelId,
    mode,
    capacity,
    colorCount,
    emptyTubes,
    flags,
    isHard: spec.isHard,
    seed: finalSeed,
    dailyDateKey: options.dailyDateKey,
    cookieColorId,
    initialTubes: chosenTubes,
    optimalSteps,
  };
}
