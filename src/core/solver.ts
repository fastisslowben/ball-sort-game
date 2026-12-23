import type { Board, Solution, Tube } from '../contracts'
import { canMove, canSelect, move, won } from './board'

export const NODE_BUDGET = 200_000
export interface Candidate {
  from: number
  to: number
  count: number
  score: number
}

// IDs affect rendering and rewind, never legal moves. Encode all rule-relevant
// state directly; no truncated hash that could report a false dead end.
const byte = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'))

function hex(t: Tube): string {
  const flags = Number(!!t.vine) + 2 * Number(!!t.curtain) + 4 * Number(!!t.partial)
  let key = byte[(t.capacity << 4) | t.balls.length] + byte[(flags << 4) | ((t.limit ?? -1) + 1)]
  for (const ball of t.balls) {
    key += byte[ball.color | (ball.hidden ? 16 : 0) | (ball.magnet ? 32 : 0) | ((ball.ice ?? 0) << 6)]
  }
  return key
}

function plain(t: Tube): boolean {
  return (
    !t.vine &&
    !t.curtain &&
    !t.partial &&
    t.limit === undefined &&
    !t.balls.some((ball) => ball.hidden || ball.ice || ball.magnet)
  )
}

function hash(b: Board, canonical: boolean): bigint {
  const keys = b.tubes.map(hex)
  if (canonical) {
    const movable = b.tubes.flatMap((t, i) => (plain(t) ? [i] : []))
    const sorted = movable.map((i) => keys[i]).sort()
    movable.forEach((i, j) => {
      keys[i] = sorted[j]
    })
  }
  return BigInt('0x1' + byte[b.flags] + byte[b.cookie ?? 0] + keys.join(''))
}
export const computeHash = (b: Board) => hash(b, true)
export const computeExactHash = (b: Board) => hash(b, false)

/** Dev §3.1 capacity formula, including the reserved frozen-target branch. */
export function scoreMove(b: Board, from: number, to: number, count: number): number {
  const target = b.tubes[to],
    top = target.balls.at(-1)
  if (!top) return 10 + count
  if (top.color === b.tubes[from].balls.at(-1)?.color)
    return (target.balls.length + count >= target.capacity ? 150 : 50) + count
  return top.ice ? 5 + count : count
}

/**
 * The §3.1 example awards 52 for filling [3,1] with two 1s. The raw
 * capacity formula yields 152. To preserve the example ordering,
 * reserve the completion bonus for an actual seal.
 */
function priority(b: Board, from: number, to: number, count: number): number {
  const target = b.tubes[to]
  const raw = scoreMove(b, from, to, count)
  return raw >= 150 && (target.partial || target.balls.some((ball) => ball.color !== target.balls[0].color))
    ? 50 + count
    : raw
}

export function buildCandidates(b: Board, previous?: Candidate): Candidate[] {
  const moves: Candidate[] = []
  const empty = new Set<number>()
  const targets: number[] = []
  const thawing = b.tubes.some((t) => t.balls.some((ball) => ball.ice))
  b.tubes.forEach((t, i) => {
    if (t.curtain || t.vine || t.balls.length >= t.capacity) return
    if (!t.balls.length && plain(t)) {
      if (empty.has(t.capacity)) return
      empty.add(t.capacity)
    }
    targets.push(i)
  })
  b.tubes.forEach((source, from) => {
    if (!canSelect(b, from)) return
    for (const to of targets) {
      const count = canMove(b, from, to)
      if (!count) continue
      const dest = b.tubes[to]
      // Don't discard apparently reversible moves if ice can thaw or modifiers change.
      if (!thawing && plain(source) && plain(dest)) {
        if (previous?.from === to && previous.to === from && previous.count === count) continue
        if (!dest.balls.length && count === source.balls.length && source.capacity === dest.capacity) continue
      }
      moves.push({ from, to, count, score: priority(b, from, to, count) })
    }
  })
  return moves.sort((a, b) => b.score - a.score || a.from - b.from || a.to - b.to)
}

interface Frame {
  board: Board
  moves: Candidate[]
  next: number
}

/** Iterative DFS. Discard the generator or abort its signal to cancel a stale request. */
export function* search(b: Board, budget = NODE_BUDGET, signal?: AbortSignal): Generator<void, Solution> {
  const visited = new Set<bigint>()
  const frames: Frame[] = []
  let board = b,
    previous: Candidate | undefined
  const max = Math.min(Math.floor(budget) || 0, NODE_BUDGET)
  while (true) {
    if (signal?.aborted || visited.size >= max)
      return { status: 'BudgetExceeded', path: [], nodes: visited.size }
    const key = computeHash(board)
    if (!visited.has(key)) {
      visited.add(key)
      if (won(board)) {
        const path = frames.map((frame) => {
          const { from, to } = frame.moves[frame.next - 1]
          return { from, to }
        })
        return { status: 'Solvable', path, nodes: visited.size }
      }
      const moves = buildCandidates(board, previous)
      if (
        !frames.length &&
        !moves.length &&
        !board.tubes.some((_, i) => board.tubes.some((_, j) => canMove(board, i, j)))
      )
        return { status: 'ZeroLegalMoves', path: [], nodes: visited.size }
      frames.push({ board, moves, next: 0 })
      if (visited.size % 200 === 0) {
        yield
        if (signal?.aborted) return { status: 'BudgetExceeded', path: [], nodes: visited.size }
      }
    }
    while (frames.length && frames.at(-1)!.next === frames.at(-1)!.moves.length) frames.pop()
    const frame = frames.at(-1)
    if (!frame) return { status: 'ExhaustedUnsolvable', path: [], nodes: visited.size }
    const choice = frame.moves[frame.next++]
    const step = move(frame.board, choice.from, choice.to)
    // A reverse trip after a reveal or thaw can reach a genuinely new state.
    previous =
      step.thawedFrozenDeltas.length || step.revealedQuestionBallIds.length || step.kind === 'magnet'
        ? undefined
        : choice
    board = step.after
  }
}

const cache = new Map<bigint, Solution>()

export function solve(b: Board, budget = NODE_BUDGET): Solution {
  const key = computeExactHash(b)
  const cached = cache.get(key)
  if (cached && cached.nodes <= budget) return { ...cached, path: cached.path.map((pair) => ({ ...pair })) }
  const iterator = search(b, budget)
  let result = iterator.next()
  while (!result.done) result = iterator.next()
  if (result.value.status !== 'BudgetExceeded' && result.value.path.length < 256) {
    if (cache.size >= 128) cache.delete(cache.keys().next().value!)
    cache.set(key, { ...result.value, path: result.value.path.map((pair) => ({ ...pair })) })
  }
  return result.value
}
