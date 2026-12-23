import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Board, Tube } from '../src/contracts'
import { run, won, completed, canMove, canSelect, move } from '../src/core/board'
import {
  NODE_BUDGET,
  solve,
  search,
  scoreMove,
  buildCandidates,
  computeExactHash,
  computeHash,
} from '../src/core/solver'
import { shuffle, eligible } from '../src/core/shuffle'

function board(...rows: number[][]): Board {
  return {
    flags: 0,
    tubes: rows.map((a, i) => ({ capacity: 4, balls: a.map((color, j) => ({ id: i + '-' + j, color })) })),
  }
}

const colors = (t: Tube) => t.balls.map((x) => x.color)
const ids = (b: Board) => b.tubes.flatMap((t) => t.balls.map((x) => x.id)).sort()

test('BallSortSolver §3.1 — all five example candidates, ties, and both specified prunings', () => {
  const b = board([2, 1, 1], [1, 1], [3, 1], [], [])
  const moves = buildCandidates(b)
  assert.deepEqual(
    moves.map((m) => [m.from, m.to, m.count, m.score]),
    [
      [0, 1, 2, 152],
      [0, 2, 2, 52],
      [1, 2, 2, 52],
      [1, 0, 1, 51],
      [2, 0, 1, 51], // Additional legal partial fills, absent from the example list
      [2, 1, 1, 51],
      [0, 3, 2, 12],
      [2, 3, 1, 11],
    ],
  )
  assert.ok(!moves.some((m) => m.to === 4 || (m.from === 1 && m.to === 3)))
  assert.equal(canMove(b, 1, 3), 2) // Solver-only pruning never limits touch input
  assert.equal(canMove(b, 0, 4), 2)
  assert.equal(solve(b).status, 'ExhaustedUnsolvable') // 5 orange, one purple, one green
})

test('ScoreMove §3.1 — raw capacity formula vs actual seal on a mixed destination', () => {
  const b = board([2, 1, 1], [1, 1], [3, 1], [], [], [2])
  assert.equal(scoreMove(b, 0, 1, 2), 152)
  assert.equal(scoreMove(b, 0, 2, 2), 152)
  assert.equal(move(b, 0, 1).wasTargetCompletedAfter, true)
  assert.equal(move(b, 0, 2).wasTargetCompletedAfter, false)
  assert.equal(scoreMove(b, 2, 1, 1), 51)
  assert.equal(scoreMove(b, 0, 3, 2), 12)
  assert.equal(scoreMove(b, 0, 5, 1), 1)
  b.tubes[5].balls[0].ice = 1
  assert.equal(scoreMove(b, 0, 5, 1), 6)
})

test('Selection, top-first grouping, full mixed and partial helper tubes', () => {
  const b = board([3, 2, 2, 2], [2, 2], [], [3, 3, 3, 3], [1, 2, 3, 4])
  assert.equal(canSelect(b, 4), true)
  assert.equal(canSelect(b, 3), false)
  assert.equal(canSelect(b, 3, true), true)
  assert.equal(canSelect(b, 2), false)
  assert.equal(run(b.tubes[0]), 3)
  assert.equal(canMove(b, 0, 1), 2)
  assert.equal(canMove(b, 0, 2), 3)
  assert.equal(canMove(b, 0, 3), 0)
  assert.equal(canMove(b, 0, 0), 0)
  assert.equal(canMove(b, 4, 1), 0)
  assert.throws(() => move(b, 4, 1), RangeError)
  assert.deepEqual(
    move(b, 0, 1).after.tubes[1].balls.map((x) => x.id),
    ['1-0', '1-1', '0-3', '0-2'],
  )
  Object.assign(b.tubes[2], { capacity: 1, partial: true })
  const result = move(b, 0, 2)
  assert.equal(result.count, 1)
  assert.equal(completed(result.after.tubes[2]), false)
  assert.equal(canSelect(result.after, 2), true)
})

test('Question reveal, thaw, limited export and one lock of each type are atomic', () => {
  const b = board([1, 1], [1, 1, 1], [2], [2], [2], [2])
  b.tubes[0].balls[0].hidden = true
  b.tubes[0].limit = 1
  b.tubes[2].vine = b.tubes[3].vine = true
  b.tubes[3].balls[0].ice = 2
  b.tubes[4].curtain = b.tubes[5].curtain = true
  const before = structuredClone(b)
  assert.equal(run(b.tubes[0]), 1)
  const step = move(b, 0, 1)
  assert.deepEqual(step.before, before)
  assert.deepEqual(b, before)
  assert.deepEqual(step.revealedQuestionBallIds, ['0-0'])
  assert.deepEqual(step.thawedFrozenDeltas, [{ ballId: '3-0', prevIce: 2 }])
  assert.equal(step.after.tubes[3].balls[0].ice, 1)
  assert.deepEqual(step.unlockedVineTubeIds, [2])
  assert.deepEqual(step.unlockedCurtainTubeIds, [4])
  assert.equal(step.limitOutTubeId, 0)
  assert.equal(step.after.tubes[0].limit, 0)
  assert.equal(canSelect(step.after, 0), false)
  assert.equal(canSelect(step.after, 1), false)
  assert.equal(canSelect(step.after, 2), true)
  assert.equal(canSelect(step.after, 3), false)
  assert.equal(canSelect(step.after, 4), true)
  assert.equal(canSelect(step.after, 5), false)
  assert.equal(canMove(step.after, 2, 5), 0)
  assert.deepEqual(ids(step.after), ids(b))
})

test('Frozen top cannot export, pure relocation is useful while other balls thaw', () => {
  const b = board([1, 1], [1, 1], [])
  b.tubes[0].balls[1].ice = 1
  assert.equal(canSelect(b, 0), false)
  assert.equal(canMove(b, 1, 0), 2)
  assert.equal(canMove(b, 0, 1), 0)
  assert.ok(buildCandidates(b).some((m) => m.from === 1 && m.to === 2))
  assert.equal(canSelect(move(b, 1, 2).after, 0), true)
})

test('A completed tube releases a previously exhausted outlet', () => {
  const b = board([1, 2], [2, 2], [2], [1, 1, 1])
  b.tubes[0].limit = 1
  const a = move(b, 0, 1).after
  assert.equal(canMove(a, 0, 3), 0)
  const c = move(a, 2, 1).after
  assert.equal(canMove(c, 0, 3), 1)
  assert.equal(won(move(c, 0, 3).after), true)
})

test('Magnet pulls buried balls with original slots and never removes locked or icy balls', () => {
  const b = board([2, 1], [], [1, 2, 1], [1, 2], [1], [1], [1])
  b.tubes[0].balls[1].magnet = true
  b.tubes[2].balls[0].hidden = true
  b.tubes[4].vine = true
  b.tubes[5].curtain = true
  b.tubes[6].balls[0].ice = 1
  const before = structuredClone(b)
  const step = move(b, 0, 1)
  assert.equal(step.kind, 'magnet')
  assert.equal(step.count, 1)
  assert.deepEqual(step.magnetSnapshot, [
    { fromTube: 2, fromSlot: 2, ballId: '2-2' },
    { fromTube: 2, fromSlot: 0, ballId: '2-0' },
    { fromTube: 3, fromSlot: 0, ballId: '3-0' },
  ])
  assert.ok(completed(step.after.tubes[1]))
  assert.deepEqual(step.after.tubes.map(colors), [[2], [1, 1, 1, 1], [2], [2], [1], [1], [1]])
  assert.deepEqual(ids(step.after), ids(b))
  assert.deepEqual(step.before, before)
  assert.deepEqual(b, before)
  const guarded = board([1], [], [1], [1], [1])
  guarded.tubes[0].balls[0].magnet = true
  guarded.tubes[2].vine = true
  guarded.tubes[3].curtain = true
  guarded.tubes[4].balls[0].ice = 1
  assert.deepEqual(move(guarded, 0, 1).after.tubes.map(colors), [[], [1], [1], [1], [1]])
})

test('ShuffleRules keep ice in place and prefer a changed exportable order', () => {
  const b = board([1, 2, 3, 4], [3], [2, 2, 2, 2], [], [6, 6])
  b.tubes[0].balls[1].ice = 1
  b.tubes[0].balls[2].hidden = true
  b.tubes[3].curtain = true
  const before = structuredClone(b)
  assert.deepEqual(b.tubes.map(eligible), [true, false, false, false, false])
  const step = shuffle(b, 0)!
  assert.deepEqual(
    step.shuffleSnapshot?.prevUnfrozenOrder,
    b.tubes[0].balls.filter((x) => !x.ice),
  )
  assert.equal(step.kind, 'shuffle')
  assert.deepEqual(step.after.tubes[0].balls[1], b.tubes[0].balls[1])
  assert.deepEqual(colors(step.after.tubes[0]), [1, 2, 4, 3])
  assert.equal(canMove(step.after, 0, 1), 1)
  assert.deepEqual(step.revealedQuestionBallIds, ['0-2'])
  assert.deepEqual(b, before)
  assert.deepEqual(step.before, before)
  b.tubes[0].vine = true
  assert.equal(shuffle(b, 0), null)
  b.tubes[0].vine = false
  b.tubes[0].balls.forEach((x) => (x.ice = 2))
  assert.equal(shuffle(b, 0), null)
})

test('ShuffleRules preserve an exportable top if necessary and fall back when none is possible', () => {
  const b = board([1, 2, 3], [3])
  assert.deepEqual(colors(shuffle(b, 0)!.after.tubes[0]), [2, 1, 3])
  b.tubes[1].vine = true
  assert.notDeepEqual(colors(shuffle(b, 0)!.after.tubes[0]), [1, 2, 3])
})

test('Exact and canonical keys encode local state and permute only ordinary tubes', () => {
  const a = board([1], [2], [])
  const b = board([2], [1], [])
  assert.equal(computeHash(a), computeHash(b))
  assert.notEqual(computeExactHash(a), computeExactHash(b))
  const variants = [
    { vine: true },
    { curtain: true },
    { limit: 0 },
    { limit: 1 },
    { partial: true },
    { capacity: 6 },
  ].map((fields) => {
    const x = structuredClone(a)
    Object.assign(x.tubes[0], fields)
    return x
  })
  for (const fields of [{ hidden: true }, { ice: 1 }, { ice: 2 }, { magnet: true }]) {
    const x = structuredClone(a)
    Object.assign(x.tubes[0].balls[0], fields)
    variants.push(x)
  }
  assert.equal(new Set([a, ...variants].map(computeHash)).size, variants.length + 1)
  assert.equal(new Set([a, ...variants].map(computeExactHash)).size, variants.length + 1)
})

test('BallSortSolver replays, caches defensively, prunes direct reversals and respects reduced budgets', () => {
  const b = board([1, 2, 1, 2], [2, 1, 2, 1], [])
  const initial = board([2, 2, 1, 1], [3, 2, 1])
  const first = buildCandidates(initial)[0]
  const child = move(initial, first.from, first.to).after
  assert.equal(canMove(child, first.to, first.from), first.count)
  assert.ok(
    !buildCandidates(child, first).some(
      (m) => m.from === first.to && m.to === first.from && m.count === first.count,
    ),
  )
  const solution = solve(b)
  assert.equal(solution.status, 'Solvable')
  assert.ok(won(solution.path.reduce((a, { from, to }) => move(a, from, to).after, b)))
  solution.path[0].to = 99
  assert.notEqual(solve(b).path[0].to, 99)
  assert.equal(solve(b, 1).status, 'BudgetExceeded')
  assert.equal(solve(b, 0).nodes, 0)
  assert.equal(NODE_BUDGET, 200000)
})

test('BallSortSolver distinguishes no legal move, exhaustion and interrupted work', () => {
  assert.equal(solve(board([1, 2, 1, 2], [2, 1, 2, 1])).status, 'ZeroLegalMoves')
  assert.equal(solve(board([3, 2, 1, 3], [2, 1, 3, 3], [2, 2, 1, 1], [])).status, 'ExhaustedUnsolvable')
  const b = board(
    [1, 6, 7, 1],
    [7, 4, 4, 3],
    [2, 1, 4, 3],
    [5, 4, 2, 3],
    [5, 2, 1, 6],
    [5, 6, 3, 2],
    [5, 7, 6, 7],
    [],
  )
  const abort = new AbortController()
  const iterator = search(b, NODE_BUDGET, abort.signal)
  assert.equal(iterator.next().done, false)
  abort.abort()
  assert.deepEqual(iterator.next(), { done: true, value: { status: 'BudgetExceeded', path: [], nodes: 200 } })
  assert.equal(solve(b).status, 'ExhaustedUnsolvable')
})

// Reference traversal for small boards: no symmetry, heuristics, empty-target
// reduction, reverse-move pruning, or cap on explored states.
function exhaustive(initial: Board) {
  const pending = [initial],
    seen = new Set<bigint>()
  while (pending.length) {
    const current = pending.pop()!
    if (won(current)) return true
    const key = computeExactHash(current)
    if (seen.has(key)) continue
    seen.add(key)
    current.tubes.forEach((_, i) =>
      current.tubes.forEach((_, j) => {
        if (canMove(current, i, j)) pending.push(move(current, i, j).after)
      }),
    )
  }
  return false
}

test('BallSortSolver agrees with unpruned traversal on every two-color 4+4 initial deal and six modifier cases', () => {
  let checked = 0
  for (let mask = 0; mask < 256; mask++) {
    const deal = Array.from({ length: 8 }, (_, i) => ((mask >> i) & 1) + 1)
    if (deal.filter((x) => x === 1).length !== 4) continue
    for (const variant of ['plain', 'vine', 'curtain', 'ice', 'magnet', 'question', 'limit']) {
      const b = board(deal.slice(0, 4), deal.slice(4), [])
      const left = b.tubes[0]
      if (variant === 'vine') left.vine = true
      if (variant === 'curtain') left.curtain = true
      if (variant === 'ice') left.balls[1].ice = 2
      if (variant === 'magnet') left.balls[3].magnet = true
      if (variant === 'question') left.balls[2].hidden = true
      if (variant === 'limit') left.limit = 1
      const solution = solve(b)
      assert.equal(solution.status === 'Solvable', exhaustive(b), variant + ' ' + deal.join())
      if (solution.status === 'Solvable') {
        assert.ok(won(solution.path.reduce((a, { from, to }) => move(a, from, to).after, b)))
      }
      checked++
    }
  }
  assert.equal(checked, 490)
})
