// BallSortSolver — deterministic heuristic DFS with canonical-hash dedupe,
// 4 pruning rules, exact ScoreMove and a 200,000-node budget (dev spec §3.1).
import { BoardState, type MoveOptions } from './boardState';
import { SOLVER_BUDGET } from './constants';
import type { Move, RecordStep, ScoredMove, SolveResult } from './types';

/**
 * ScoreMove (dev spec §3.1). Tier 1 ("直接集满整管") = the move seals the target as a full
 * monochrome tube. This reading is the one that reproduces every value of the §3.1 truth
 * sample (e.g. T0 → T2 onto [3,1] must score 52, not 152) — see SPEC_NOTES.md.
 */
export function scoreMove(state: BoardState, from: number, to: number, moveCount: number): number {
  const toCount = state.getCount(to);
  if (toCount >= 1 && state.getTopColor(to) === state.getTopColor(from)) {
    const base = toCount + moveCount >= state.getCapacity(to) && isMonochrome(state, to) ? 150 : 50;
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

function isMonochrome(state: BoardState, i: number): boolean {
  const b = state.tubes[i].balls;
  for (let k = 1; k < b.length; k++) if (b[k].color !== b[0].color) return false;
  return true;
}

/** per capacity class keep only the lowest-index importable empty tube */
export function dedupeEmptyTargets(state: BoardState): boolean[] {
  const allowed = new Array<boolean>(state.size).fill(true);
  const seen = new Set<number>();
  for (let i = 0; i < state.size; i++) {
    if (!state.isEmpty(i) || state.isLocked(i)) continue;
    const cap = state.getCapacity(i);
    if (seen.has(cap)) allowed[i] = false;
    else seen.add(cap);
  }
  return allowed;
}

export function isImmediateUndo(last: Move | null | undefined, from: number, to: number, moveCount: number): boolean {
  return !!last && last.from === to && last.to === from && last.count === moveCount;
}

export function isPureRelocation(state: BoardState, from: number, to: number, moveCount: number): boolean {
  if (!state.isEmpty(to)) return false;
  const src = state.tubes[from];
  if (src.curtain || src.vine || src.limitOut !== undefined) return false;
  if (moveCount !== src.balls.length) return false;
  const c = src.balls[0].color;
  for (const b of src.balls) if (b.color !== c || b.hidden || (b.ice ?? 0) > 0) return false;
  return true;
}

export interface CandidateTrace {
  move: ScoredMove;
}

export function buildCandidates(state: BoardState, last: Move | null = null, opts: MoveOptions = {}): ScoredMove[] {
  const out: ScoredMove[] = [];
  const emptyAllowed = dedupeEmptyTargets(state);
  for (let from = 0; from < state.size; from++) {
    if (!state.canSelectSource(from, opts)) continue;
    const run = state.countTopSameMovable(from);
    if (run <= 0) continue;
    for (let to = 0; to < state.size; to++) {
      if (to === from) continue;
      if (!state.canImport(from, to)) continue;
      if (state.isEmpty(to) && !emptyAllowed[to]) continue;
      const moveCount = Math.min(run, state.getRemain(to));
      if (moveCount <= 0) continue;
      if (isImmediateUndo(last, from, to, moveCount)) continue;
      if (isPureRelocation(state, from, to, moveCount)) continue;
      out.push({ from, to, count: moveCount, score: scoreMove(state, from, to, moveCount) });
    }
  }
  out.sort((a, b) => b.score - a.score || a.from - b.from || a.to - b.to);
  return out;
}

interface Frame {
  cands: ScoredMove[];
  idx: number;
  step: RecordStep | null; // step that led into this frame
  move: Move | null;
}

export interface CancellationToken {
  cancelled: boolean;
}

/**
 * Resumable solver: `run(n)` expands at most n nodes, so callers can time-slice
 * the search across frames (async / cancellable) without blocking the UI.
 */
export class BallSortSolver {
  private state: BoardState;
  private stack: Frame[] = [];
  private visited = new Set<bigint>();
  nodes = 0;
  result: SolveResult | null = null;

  constructor(
    initial: BoardState,
    private budget = SOLVER_BUDGET,
    private opts: MoveOptions = {},
  ) {
    this.state = initial.clone();
    if (this.state.isWin()) {
      this.result = { status: 'Solved', path: [], nodes: 0 };
      return;
    }
    if (this.state.legalMoves(opts).length === 0) {
      this.result = { status: 'ZeroLegalMoves', path: [], nodes: 0 };
      return;
    }
    this.visited.add(this.state.computeHash());
    this.stack.push({ cands: buildCandidates(this.state, null, opts), idx: 0, step: null, move: null });
  }

  run(maxNodes = Infinity): SolveResult | null {
    if (this.result) return this.result;
    let expanded = 0;
    while (this.stack.length > 0) {
      if (expanded >= maxNodes) return null;
      const top = this.stack[this.stack.length - 1];
      if (top.idx >= top.cands.length) {
        this.stack.pop();
        if (top.step) this.state.undoMove(top.step);
        continue;
      }
      const m = top.cands[top.idx++];
      const step = this.state.applyMove(m.from, m.to, m.count);
      const h = this.state.computeHash();
      if (this.visited.has(h)) {
        this.state.undoMove(step);
        continue;
      }
      this.visited.add(h);
      this.nodes++;
      expanded++;
      const move = { from: m.from, to: m.to, count: m.count };
      if (this.state.isWin()) {
        const path = this.stack.filter((f) => f.move).map((f) => f.move as Move);
        path.push(move);
        this.result = { status: 'Solved', path, nodes: this.nodes };
        return this.result;
      }
      if (this.nodes >= this.budget) {
        this.result = { status: 'BudgetExceeded', path: [], nodes: this.nodes };
        return this.result;
      }
      this.stack.push({ cands: buildCandidates(this.state, move, this.opts), idx: 0, step, move });
    }
    this.result = { status: 'ExhaustedUnsolvable', path: [], nodes: this.nodes };
    return this.result;
  }

  static solve(state: BoardState, budget = SOLVER_BUDGET, opts: MoveOptions = {}): SolveResult {
    return new BallSortSolver(state, budget, opts).run() as SolveResult;
  }

  /** time-sliced async solve with cancellation */
  static solveAsync(
    state: BoardState,
    token: CancellationToken,
    budget = SOLVER_BUDGET,
    sliceNodes = 4000,
  ): Promise<SolveResult | null> {
    const s = new BallSortSolver(state, budget);
    return new Promise((resolve) => {
      const tick = () => {
        if (token.cancelled) return resolve(null);
        const r = s.run(sliceNodes);
        if (r) return resolve(r);
        setTimeout(tick, 0);
      };
      tick();
    });
  }
}

/** BFS shortest solution length for small boards (used to grade FTUE levels) */
export function optimalSteps(initial: BoardState, maxStates = 60000): number | null {
  if (initial.isWin()) return 0;
  let frontier: BoardState[] = [initial.clone()];
  const seen = new Set<string>([initial.canonicalKey()]);
  let depth = 0;
  while (frontier.length && seen.size < maxStates) {
    depth++;
    const next: BoardState[] = [];
    for (const s of frontier) {
      for (const m of s.legalMoves()) {
        const c = s.clone();
        c.applyMove(m.from, m.to, m.count);
        const k = c.canonicalKey();
        if (seen.has(k)) continue;
        if (c.isWin()) return depth;
        seen.add(k);
        next.push(c);
      }
    }
    frontier = next;
  }
  return null;
}

/** compact the DFS path: drop no-op ping-pong pairs (A→B then B→A with same count) */
export function compactPath(path: Move[]): Move[] {
  const out: Move[] = [];
  for (const m of path) {
    const p = out[out.length - 1];
    if (p && p.from === m.to && p.to === m.from && p.count === m.count) out.pop();
    else out.push(m);
  }
  return out;
}
