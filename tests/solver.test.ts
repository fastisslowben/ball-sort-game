import { describe, expect, it } from 'vitest';
import { BoardState } from '../src/core/boardState';
import { BallSortSolver, buildCandidates, dedupeEmptyTargets, isImmediateUndo, isPureRelocation, optimalSteps, scoreMove } from '../src/core/solver';

/** dev spec §3.1 multi-candidate truth sample: cap 4, T0 [2,1,1] T1 [1,1] T2 [3,1] T3 [] T4 [] */
const sample = () => BoardState.fromColors([[2, 1, 1], [1, 1], [3, 1], [], []], 4);

describe('BallSortSolver — §3.1 multi-candidate competition truth sample', () => {
  const st = sample();
  const cands = buildCandidates(st);
  const find = (f: number, t: number) => cands.find((c) => c.from === f && c.to === t);
  const rank = (f: number, t: number) => cands.findIndex((c) => c.from === f && c.to === t);

  it('T0 → T1 moves 2 and fills the tube: 150 + 2 = 152, absolute Rank #1', () => {
    expect(find(0, 1)).toMatchObject({ count: 2, score: 152 });
    expect(rank(0, 1)).toBe(0);
  });

  it('T0 → T2 stacks 2: 50 + 2 = 52', () => {
    expect(find(0, 2)).toMatchObject({ count: 2, score: 52 });
  });

  it('T1 → T2 also scores 52 and loses the tie-break (from ASC: 0 < 1)', () => {
    expect(find(1, 2)).toMatchObject({ count: 2, score: 52 });
    expect(rank(0, 2)).toBeLessThan(rank(1, 2));
  });

  it('T2 → T1 moves 1: 50 + 1 = 51, ranked after both 52s', () => {
    expect(find(2, 1)).toMatchObject({ count: 1, score: 51 });
    expect(rank(1, 2)).toBeLessThan(rank(2, 1));
  });

  it('T0 → T3 is a non-pure relocation into an empty tube: 10 + 2 = 12, ranked after the 51', () => {
    expect(find(0, 3)).toMatchObject({ count: 2, score: 12 });
    expect(rank(2, 1)).toBeLessThan(rank(0, 3));
  });

  it('T1 → T3 is pruned by IsPureRelocation (T1 is pure color 1)', () => {
    expect(find(1, 3)).toBeUndefined();
    expect(isPureRelocation(st, 1, 3, 2)).toBe(true);
    expect(isPureRelocation(st, 0, 3, 2)).toBe(false);
  });

  it('* → T4 is pruned by DedupeEmptyTargets (same capacity as T3)', () => {
    expect(cands.some((c) => c.to === 4)).toBe(false);
    expect(dedupeEmptyTargets(st)).toEqual([true, true, true, true, false]);
  });

  it('listed candidates keep the exact documented relative order', () => {
    const order = [[0, 1], [0, 2], [1, 2], [2, 1], [0, 3]].map(([f, t]) => rank(f, t));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('tier 1 means sealing a monochrome tube; topping off mixed T0 is a 50-tier stack (see SPEC_NOTES.md)', () => {
    // T1 → T0 / T2 → T0 are legal but unlisted in §3.1: both fill [2,1,1] without sealing it → 50 + 1
    expect(scoreMove(st, 1, 0, 1)).toBe(51);
    expect(scoreMove(st, 2, 0, 1)).toBe(51);
    expect(rank(0, 1)).toBe(0);
    expect(rank(0, 2)).toBe(1); // T0 → T2 is Rank #2 exactly as documented
    expect(rank(1, 2)).toBe(2); // T1 → T2 is Rank #3 exactly as documented
  });

  it('deterministic sort key (score DESC, from ASC, to ASC)', () => {
    for (let i = 1; i < cands.length; i++) {
      const a = cands[i - 1];
      const b = cands[i];
      expect(a.score > b.score || (a.score === b.score && (a.from < b.from || (a.from === b.from && a.to < b.to)))).toBe(true);
    }
  });
});

describe('BallSortSolver — scoring tiers, pruning and budget', () => {
  it('empty tube tier 10 + n and fallback tier', () => {
    const st = BoardState.fromColors([[1, 2], [], [3]], 4);
    expect(scoreMove(st, 0, 1, 1)).toBe(11);
  });

  it('frozen-top target tier 5 + n', () => {
    const st = BoardState.fromColors([[1, 2], [3, 4]], 4);
    st.tubes[1].balls[1].ice = 1;
    expect(scoreMove(st, 0, 1, 1)).toBe(6);
  });

  it('IsImmediateUndo blocks ping-pong', () => {
    expect(isImmediateUndo({ from: 2, to: 1, count: 1 }, 1, 2, 1)).toBe(true);
    expect(isImmediateUndo({ from: 2, to: 1, count: 1 }, 1, 2, 2)).toBe(false);
    const st = BoardState.fromColors([[1, 2, 2], [1, 2], []], 4);
    const c = buildCandidates(st, { from: 0, to: 1, count: 1 });
    expect(c.some((m) => m.from === 1 && m.to === 0 && m.count === 1)).toBe(false);
  });

  it('the §3.1 snapshot alone is not a complete puzzle (single 2 / 3 balls) → exhausted, not budget', () => {
    expect(BallSortSolver.solve(sample()).status).toBe('ExhaustedUnsolvable');
  });

  it('solves a full board and replays the path to a win', () => {
    const st = BoardState.fromColors([[2, 1, 1, 3], [1, 1, 2, 3], [3, 2, 3, 2], [], []], 4);
    const r = BallSortSolver.solve(st);
    expect(r.status).toBe('Solved');
    const replay = st.clone();
    for (const m of r.path) {
      expect(replay.isLegalMove(m.from, m.to)).toBe(true);
      replay.applyMove(m.from, m.to, m.count);
    }
    expect(replay.isWin()).toBe(true);
  });

  it('ZeroLegalMoves when nothing can move', () => {
    const st = BoardState.fromColors([[1, 2, 1, 2], [2, 1, 2, 1]], 4);
    expect(BallSortSolver.solve(st).status).toBe('ZeroLegalMoves');
  });

  it('ExhaustedUnsolvable for a dead but movable board (never confused with budget)', () => {
    const st = BoardState.fromColors([[1, 2, 1, 2], [2, 1, 2], [3, 3, 3, 1]], 4);
    const r = BallSortSolver.solve(st);
    expect(r.status).toBe('ExhaustedUnsolvable');
  });

  it('BudgetExceeded instead of a false deadlock', () => {
    const st = BoardState.fromColors([[1, 2, 3, 4], [5, 6, 7, 8], [8, 7, 6, 5], [4, 3, 2, 1], [2, 4, 6, 8], [1, 3, 5, 7], [7, 5, 3, 1], [8, 6, 4, 2], [], []], 4);
    const r = BallSortSolver.solve(st, 5);
    expect(r.status).toBe('BudgetExceeded');
  });

  it('canonical hash merges permutations; exact hash does not', () => {
    const a = BoardState.fromColors([[1, 2], [2, 1], []]);
    const b = BoardState.fromColors([[2, 1], [1, 2], []]);
    expect(a.computeHash()).toBe(b.computeHash());
    expect(a.computeExactHash()).not.toBe(b.computeExactHash());
  });

  it('time-sliced async solve resolves and honours cancellation', async () => {
    const r = await BallSortSolver.solveAsync(BoardState.fromColors([[2, 1, 1, 3], [1, 1, 2, 3], [3, 2, 3, 2], [], []], 4), { cancelled: false }, 200000, 2);
    expect(r?.status).toBe('Solved');
    const token = { cancelled: true };
    expect(await BallSortSolver.solveAsync(sample(), token)).toBeNull();
  });

  it('optimalSteps (BFS) for tiny boards', () => {
    expect(optimalSteps(BoardState.fromColors([[1, 1, 1], [1]]))).toBe(1);
  });
});
