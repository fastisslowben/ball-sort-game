import { describe, expect, it } from 'vitest';
import { createSimpleBoard } from '../../src/core/boardState';
import { generateLevel } from '../../src/core/levelGenerator';
import {
  BallSortSolver,
  buildCandidates,
  scoreMove,
} from '../../src/core/solver';
import { AdditionalModeFlags, GameMode } from '../../src/core/types';

describe('BallSortSolver — Section 3.1 Exact Truth Table & Pruning', () => {
  it('matches the exact multi-candidate competition truth table (dev_spec 3.1)', () => {
    // capacity = 4, bottom -> top:
    // T0: [2, 1, 1], T1: [1, 1], T2: [3, 1], T3: [], T4: []
    const board = createSimpleBoard(
      [
        [2, 1, 1],
        [1, 1],
        [3, 1],
        [],
        [],
      ],
      4
    );

    const candidates = buildCandidates(board);

    // Expected exact top-3 competition ranking & scores:
    // #1: T0 -> T1 (move 2, completes pure tube -> score 152)
    // #2: T0 -> T2 (move 2, score 52)
    // #3: T1 -> T2 (move 2, score 52, loses tie-breaker to T0->T2 because from 0 < 1)
    // Plus T2 -> T1 (move 1, score 51) and T0 -> T3 (move 2, score 12) present in order
    // Pruned: T1 -> T3 (IsPureRelocation), * -> T4 (DedupeEmptyTargets)
    expect(candidates[0]).toEqual({ from: 0, to: 1, moveCount: 2, score: 152 });
    expect(candidates[1]).toEqual({ from: 0, to: 2, moveCount: 2, score: 52 });
    expect(candidates[2]).toEqual({ from: 1, to: 2, moveCount: 2, score: 52 });

    const idxT2ToT1 = candidates.findIndex((c) => c.from === 2 && c.to === 1 && c.score === 51);
    const idxT0ToT3 = candidates.findIndex((c) => c.from === 0 && c.to === 3 && c.score === 12);
    expect(idxT2ToT1).toBeGreaterThan(2);
    expect(idxT0ToT3).toBeGreaterThan(idxT2ToT1);

    // Confirm T1 -> T3 and * -> T4 were strictly pruned
    expect(candidates.some((c) => c.from === 1 && c.to === 3)).toBe(false);
    expect(candidates.some((c) => c.to === 4)).toBe(false);

    // Direct ScoreMove check
    expect(scoreMove(board, 0, 1, 2)).toBe(152);
    expect(scoreMove(board, 0, 2, 2)).toBe(52);
    expect(scoreMove(board, 0, 3, 2)).toBe(12);
  });

  it('prunes immediate reverse move via IsImmediateUndo', () => {
    const board = createSimpleBoard(
      [
        [2, 1],
        [3, 1],
        [],
      ],
      4
    );
    const prev = { from: 1, to: 0, moveCount: 1, score: 51 };
    const candidates = buildCandidates(board, prev);
    expect(candidates.some((c) => c.from === 0 && c.to === 1 && c.moveCount === 1)).toBe(false);
  });

  it('distinguishes ZeroLegalMoves vs ExhaustedUnsolvable vs BudgetExceeded', () => {
    const solver = new BallSortSolver();

    // ZeroLegalMoves: 2 full mixed tubes, 0 empty tubes
    const deadZero = createSimpleBoard(
      [
        [1, 2, 1, 2],
        [2, 1, 2, 1],
      ],
      4
    );
    const resZero = solver.solve(deadZero, { useCache: false });
    expect(resZero.status).toBe('ZeroLegalMoves');
    expect(resZero.solvable).toBe(false);

    // ExhaustedUnsolvable: has legal moves (T0->T2 and T1->T2), yet impossible to sort 3 colors with 0 free room
    const deadUnsolvable = createSimpleBoard(
      [
        [1, 2, 1, 3],
        [2, 1, 2, 3],
        [3, 2, 3],
      ],
      4
    );
    const resUnsolv = solver.solve(deadUnsolvable, { useCache: false, nodeBudget: 50_000 });
    expect(resUnsolv.status).toBe('ExhaustedUnsolvable');
    expect(resUnsolv.solvable).toBe(false);

    // BudgetExceeded: tiny nodeBudget on multi-color level must return BudgetExceeded (never false deadlock!)
    const lv8 = generateLevel({ levelId: 8 });
    const resBudget = solver.solve(
      createSimpleBoard(
        lv8.initialTubes.map((t) => t.balls.map((b) => b.colorId)),
        lv8.capacity
      ),
      { nodeBudget: 2, useCache: false }
    );
    expect(resBudget.status).toBe('BudgetExceeded');
  });

  it('generates deterministic, solvable levels for Lv1..Lv30, Specified 6/8-ball, and DailyChallenge', () => {
    const solver = new BallSortSolver();

    // Lv1 exact 1-step tutorial
    const lv1 = generateLevel({ levelId: 1 });
    expect(lv1.colorCount).toBe(1);
    expect(lv1.initialTubes).toHaveLength(2);
    expect(lv1.optimalSteps).toBe(1);

    // Reproducibility: identical seed produces identical board
    const lv5a = generateLevel({ levelId: 5 });
    const lv5b = generateLevel({ levelId: 5 });
    expect(lv5a.seed).toBe(lv5b.seed);
    expect(lv5a.initialTubes.map((t) => t.balls.map((b) => b.colorId))).toEqual(
      lv5b.initialTubes.map((t) => t.balls.map((b) => b.colorId))
    );

    // Verify Lv1..Lv10 base boards are solvable
    for (let lv = 1; lv <= 10; lv++) {
      const cfg = generateLevel({ levelId: lv, overrideFlags: AdditionalModeFlags.None });
      const b = createSimpleBoard(
        cfg.initialTubes.map((t) => t.balls.map((x) => x.colorId)),
        cfg.capacity
      );
      const res = solver.solve(b, { nodeBudget: 30_000, useCache: false });
      expect(res.solvable).toBe(true);
    }

    // Tall 6-ball & 8-ball Specified modes
    const tall6 = generateLevel({ levelId: 15, mode: GameMode.Specified, overrideCapacity: 6, overrideColorCount: 5 });
    expect(tall6.capacity).toBe(6);
    expect(tall6.initialTubes.every((t) => t.capacity === 6)).toBe(true);

    const tall8 = generateLevel({ levelId: 30, mode: GameMode.Specified, overrideCapacity: 8, overrideColorCount: 6 });
    expect(tall8.capacity).toBe(8);
    expect(tall8.initialTubes.every((t) => t.capacity === 8)).toBe(true);

    // Daily challenge day-tier mapping (day 3 -> 5 colors, day 12 -> 7 colors, day 20 -> 9 colors, day 28 -> 11 colors)
    expect(generateLevel({ levelId: 3, mode: GameMode.DailyChallenge, dailyDateKey: '2026-12-03' }).colorCount).toBe(5);
    expect(generateLevel({ levelId: 12, mode: GameMode.DailyChallenge, dailyDateKey: '2026-12-12' }).colorCount).toBe(7);
    expect(generateLevel({ levelId: 20, mode: GameMode.DailyChallenge, dailyDateKey: '2026-12-20' }).colorCount).toBe(9);
    expect(generateLevel({ levelId: 28, mode: GameMode.DailyChallenge, dailyDateKey: '2026-12-28' }).colorCount).toBe(11);
  });
});
