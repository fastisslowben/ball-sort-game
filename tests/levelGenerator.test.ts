import { describe, expect, it } from 'vitest';
import { BoardState } from '../src/core/boardState';
import { BallSortSolver } from '../src/core/solver';
import { dailyBankIndex, dailyLevel, dailyParams, levelParams, mainLevel, specifiedLevel } from '../src/core/levelGenerator';
import { GameMode } from '../src/core/types';

describe('Level generator (deterministic + solvable)', () => {
  it('Lv1 is the 1-step tutorial [1,1,1] + [1]', () => {
    const l = mainLevel(1);
    expect(l.tubes.map((t) => t.balls.map((b) => b.color))).toEqual([[1, 1, 1], [1]]);
    expect(l.solutionSteps).toBe(1);
  });

  it('FTUE curve: Lv2 2c/3t opt 6–8, Lv3-4 3c/5t opt 9–12, Lv5 5c/7t, Lv6 6c/8t, Lv7-8 7c/9t', () => {
    const l2 = mainLevel(2);
    expect([l2.colors, l2.tubes.length]).toEqual([2, 3]);
    expect(l2.solutionSteps).toBeGreaterThanOrEqual(6);
    expect(l2.solutionSteps).toBeLessThanOrEqual(8);
    for (const L of [3, 4]) {
      const l = mainLevel(L);
      expect([l.colors, l.tubes.length]).toEqual([3, 5]);
      expect(l.solutionSteps).toBeGreaterThanOrEqual(9);
      expect(l.solutionSteps).toBeLessThanOrEqual(12);
    }
    expect([5, 6, 7, 8].map((L) => [levelParams(L).colors, levelParams(L).colors + levelParams(L).empties])).toEqual([[5, 7], [6, 8], [7, 9], [7, 9]]);
  });

  it('first 4 levels are pure classic, Lv11 drops to 7 and Lv17 to 6 (sawtooth), Lv30 is 10 + 3 relief', () => {
    for (const L of [1, 2, 3, 4]) expect(levelParams(L).flags).toBe(0);
    expect(levelParams(11).colors).toBe(7);
    expect(levelParams(17).colors).toBe(6);
    expect([levelParams(30).colors, levelParams(30).empties]).toEqual([10, 3]);
    expect([501, 502].map((L) => levelParams(L).colors)).toEqual([9, 12]);
  });

  it('is deterministic and solvable across the main curve (Lv1–60 sample) with no pre-sealed tubes', () => {
    for (let L = 2; L <= 60; L += 3) {
      const a = mainLevel(L);
      const b = mainLevel(L);
      expect(a.tubes.map((t) => t.balls.map((x) => x.color))).toEqual(b.tubes.map((t) => t.balls.map((x) => x.color)));
      const st = new BoardState(a.tubes);
      for (let i = 0; i < st.size; i++) expect(st.isComplete(i)).toBe(false);
      expect(BallSortSolver.solve(st).status).toBe('Solved');
    }
  });

  it('infinite continuation: high levels generate', () => {
    for (const L of [999, 2001, 15099, 20000]) expect(BallSortSolver.solve(new BoardState(mainLevel(L).tubes)).status).toBe('Solved');
  });

  it('Specified tall tubes: cap 6 (5–10 colors) and cap 8 (4–12 colors) with 2 empties', () => {
    const six = specifiedLevel(3, 6);
    const eight = specifiedLevel(8, 8);
    expect(six.mode).toBe(GameMode.Specified);
    expect(six.capacity).toBe(6);
    expect(eight.capacity).toBe(8);
    expect(six.colors).toBeGreaterThanOrEqual(5);
    expect(eight.colors).toBeLessThanOrEqual(12);
    expect(BallSortSolver.solve(new BoardState(eight.tubes)).status).toBe('Solved');
  });

  it('daily challenge: same date → same board; color ladder 5/7/9/11; 840 bank', () => {
    const a = dailyLevel(2026, 12, 24);
    const b = dailyLevel(2026, 12, 24);
    expect(a.tubes.map((t) => t.balls.map((x) => x.color))).toEqual(b.tubes.map((t) => t.balls.map((x) => x.color)));
    expect([1, 8, 9, 16, 17, 24, 25, 31].map((d) => dailyParams(d).colors)).toEqual([5, 5, 7, 7, 9, 9, 11, 11]);
    expect(dailyBankIndex(2026, 12, 24)).toBeLessThan(840);
    expect(a.mode).toBe(GameMode.DailyChallenge);
  });
});
