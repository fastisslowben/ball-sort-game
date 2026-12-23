import { GAMEPLAY_LIMITS } from './constants';
import { BoardState } from './boardState';
import { MoveCandidate, SolveResult } from './types';

/**
 * Exact ScoreMove formula from ball_sort_dev_spec.md Section 3.1
 */
export function scoreMove(
  state: BoardState,
  from: number,
  to: number,
  moveCount: number
): number {
  const toCount = state.getCount(to);
  if (toCount >= 1 && state.getTopColor(to) === state.getTopColor(from)) {
    const completesPureTube =
      state.isTubeSingleColor(to) && toCount + moveCount >= state.getCapacity(to);
    const base = completesPureTube ? 150 : 50;
    return base + moveCount;
  }
  if (state.isEmpty(to)) {
    return 10 + moveCount;
  }
  if (state.isTopFrozen(to)) {
    return 5 + moveCount;
  }
  return moveCount;
}

/**
 * For each capacity class, return the Set of canonical empty tube indices
 * (lowest index per capacity) so equivalent empty targets are deduplicated.
 */
export function dedupeEmptyTargets(state: BoardState): Set<number> {
  const seenCapacity = new Set<number>();
  const allowed = new Set<number>();
  const n = state.getTubeCount();
  for (let i = 0; i < n; i++) {
    const t = state.getTube(i);
    if (t.balls.length === 0 && !t.isCurtainClosed && t.vineLocks === 0) {
      if (!seenCapacity.has(t.capacity)) {
        seenCapacity.add(t.capacity);
        allowed.add(i);
      }
    }
  }
  return allowed;
}

export function isImmediateUndo(
  prevMove: MoveCandidate | null,
  from: number,
  to: number,
  moveCount: number
): boolean {
  if (!prevMove) return false;
  return prevMove.from === to && prevMove.to === from && prevMove.moveCount === moveCount;
}

/**
 * Build deterministic sorted candidate moves with full pruning rules:
 * 1. CanSelectSource
 * 2. DedupeEmptyTargets
 * 3. CanImport
 * 4. IsImmediateUndo
 * 5. IsPureRelocation
 * 6. Sort by (score DESC, from ASC, to ASC)
 */
export function buildCandidates(
  state: BoardState,
  prevMove: MoveCandidate | null = null,
  allowBreakCompletedTube = false
): MoveCandidate[] {
  const n = state.getTubeCount();
  const canonicalEmpty = dedupeEmptyTargets(state);
  const candidates: MoveCandidate[] = [];

  for (let from = 0; from < n; from++) {
    if (!state.canSelectSource(from, allowBreakCompletedTube)) continue;
    const run = state.countTopSameMovable(from);
    if (run <= 0) continue;

    for (let to = 0; to < n; to++) {
      if (from === to) continue;
      if (!state.canImport(from, to)) continue;
      if (state.isEmpty(to) && !canonicalEmpty.has(to)) continue;

      const moveCount = Math.min(run, state.getRemain(to));
      if (moveCount <= 0) continue;
      if (isImmediateUndo(prevMove, from, to, moveCount)) continue;
      if (state.isPureRelocation(from, to, moveCount)) continue;

      const score = scoreMove(state, from, to, moveCount);
      candidates.push({ from, to, moveCount, score });
    }
  }

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.from !== b.from) return a.from - b.from;
    return a.to - b.to;
  });

  return candidates;
}

export interface SolverOptions {
  nodeBudget?: number;
  allowBreakCompletedTube?: boolean;
  useCache?: boolean;
}

export class BallSortSolver {
  private cache = new Map<bigint, SolveResult>();

  public clearCache(): void {
    this.cache.clear();
  }

  /**
   * Check whether there exists at least one legal move (ignoring pure relocation pruning
   * only for true zero-legal-move check, or using buildCandidates).
   */
  public hasAnyLegalMove(state: BoardState): boolean {
    const n = state.getTubeCount();
    for (let from = 0; from < n; from++) {
      if (!state.canSelectSource(from, false)) continue;
      for (let to = 0; to < n; to++) {
        if (from !== to && state.canImport(from, to)) {
          return true;
        }
      }
    }
    return false;
  }

  public solve(initialState: BoardState, options: SolverOptions = {}): SolveResult {
    const nodeBudget = options.nodeBudget ?? GAMEPLAY_LIMITS.SOLVER_NODE_BUDGET;
    const allowBreakCompletedTube = options.allowBreakCompletedTube ?? false;
    const useCache = options.useCache ?? true;

    if (initialState.isSolved()) {
      return { status: 'Solved', solvable: true, moves: [], visitedNodes: 0 };
    }

    const exactKey = initialState.computeExactHash();
    if (useCache && this.cache.has(exactKey)) {
      const cached = this.cache.get(exactKey)!;
      return { ...cached, moves: [...cached.moves] };
    }

    if (!this.hasAnyLegalMove(initialState)) {
      const res: SolveResult = {
        status: 'ZeroLegalMoves',
        solvable: false,
        moves: [],
        visitedNodes: 1,
      };
      if (useCache) this.cache.set(exactKey, res);
      return res;
    }

    const visited = new Set<bigint>();
    visited.add(initialState.computeHash());

    interface Frame {
      state: BoardState;
      candidates: MoveCandidate[];
      idx: number;
      moveFromParent: MoveCandidate | null;
    }

    const rootCandidates = buildCandidates(initialState, null, allowBreakCompletedTube);
    if (rootCandidates.length === 0) {
      const res: SolveResult = {
        status: 'ExhaustedUnsolvable',
        solvable: false,
        moves: [],
        visitedNodes: 1,
      };
      if (useCache) this.cache.set(exactKey, res);
      return res;
    }

    const stack: Frame[] = [
      {
        state: initialState.clone(),
        candidates: rootCandidates,
        idx: 0,
        moveFromParent: null,
      },
    ];

    let visitedNodes = 1;
    let budgetHit = false;

    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      if (top.idx >= top.candidates.length) {
        stack.pop();
        continue;
      }

      if (visitedNodes >= nodeBudget) {
        budgetHit = true;
        break;
      }

      const move = top.candidates[top.idx++];
      const nextState = top.state.clone();
      nextState.applySimpleMove(move.from, move.to, move.moveCount);
      visitedNodes++;

      if (nextState.isSolved()) {
        const path: MoveCandidate[] = [];
        for (let i = 1; i < stack.length; i++) {
          if (stack[i].moveFromParent) path.push(stack[i].moveFromParent!);
        }
        path.push(move);
        const res: SolveResult = {
          status: 'Solved',
          solvable: true,
          moves: path,
          visitedNodes,
        };
        if (useCache) this.cache.set(exactKey, res);
        return res;
      }

      const h = nextState.computeHash();
      if (visited.has(h)) continue;
      visited.add(h);

      const nextCandidates = buildCandidates(nextState, move, allowBreakCompletedTube);
      if (nextCandidates.length > 0) {
        stack.push({
          state: nextState,
          candidates: nextCandidates,
          idx: 0,
          moveFromParent: move,
        });
      }
    }

    const result: SolveResult = {
      status: budgetHit ? 'BudgetExceeded' : 'ExhaustedUnsolvable',
      solvable: false,
      moves: [],
      visitedNodes,
    };
    if (useCache && !budgetHit) {
      this.cache.set(exactKey, result);
    }
    return result;
  }
}

export const sharedSolver = new BallSortSolver();
