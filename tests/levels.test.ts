import assert from 'node:assert/strict'
import test from 'node:test'
import { Flags, GameMode, type Board, type LevelRequest } from '../src/contracts'
import { canMove, completed, move, won } from '../src/core/board'
import { solve } from '../src/core/solver'
import { catalogs, flagsFor, generate, lowerBound, questionLayouts } from '../src/levels'

import { mainRequest } from '../src/run'

const main = (level: number): LevelRequest => mainRequest(level, false)

function replay(req: LevelRequest) {
  const board = generate(req)
  const balls = board.tubes.flatMap((t) => t.balls)
  assert.equal(new Set(balls.map((ball) => ball.id)).size, balls.length)
  const counts = new Map<number, number>()
  for (const { color } of balls) counts.set(color, 1 + (counts.get(color) ?? 0))
  for (const count of counts.values()) assert.equal(count, board.tubes[0].capacity)
  assert.ok(board.tubes.every((t) => !completed(t) && !t.balls.at(-1)?.hidden))
  const solution = solve(board)
  assert.equal(solution.status, 'Solvable')
  let current = board
  for (const step of solution.path) current = move(current, step.from, step.to).after
  assert.ok(won(current))
  if (req.mode === GameMode.Normal && req.level > 500 && !req.colors) {
    assert.ok(lowerBound(board) >= 24)
    assert.ok(solution.path.length <= 42)
  }
  return board
}

// No move scoring, candidate pruning, or DFS cache. Exhaustively enumerate
// all legal transfers in ascending depth to prove optimal tutorial lengths.
function shortest(board: Board) {
  const queue = [{ board, d: 0 }],
    seen = new Set<string>()
  for (const { board: b, d } of queue) {
    if (won(b)) return d
    const key = b.tubes
      .map((t) => t.balls.map((ball) => ball.color).join(''))
      .sort()
      .join('|')
    if (seen.has(key)) continue
    seen.add(key)
    b.tubes.forEach((_, i) =>
      b.tubes.forEach((_, j) => {
        if (canMove(b, i, j)) queue.push({ board: move(b, i, j).after, d: d + 1 })
      }),
    )
  }
  return Infinity
}

test('Opening puzzles have optimal lengths 1, 7, 10 and 10', () => {
  const boards = [1, 2, 3, 4].map((n) => replay(main(n)))
  assert.deepEqual(boards.map(shortest), [1, 7, 10, 10])
  assert.deepEqual(
    boards[0].tubes.map((t) => t.balls.map((ball) => ball.color)),
    [[1, 1, 1], [1]],
  )
})

test('First 100 levels plus milestones, late and unbounded play all solve by legal replay', () => {
  let seen = Flags.None
  for (const level of [
    ...Array.from({ length: 100 }, (_, i) => i + 1),
    120,
    287,
    500,
    501,
    502,
    2001,
    2002,
    15099,
    15100,
    1000001,
    1000002,
  ]) {
    const req = main(level)
    const b = replay(req)
    assert.deepEqual(generate(req), b)
    assert.equal(b.flags, flagsFor(level))
    seen |= b.flags
    assert.equal(b.tubes[0].capacity, level % 5 === 0 ? (level % 10 === 0 ? 8 : 6) : 4)
    const count = b.tubes.filter((t) => t.balls.length > 0).length
    if (level >= 2 && level <= 9) assert.equal(count, [0, 0, 2, 3, 3, 5, 6, 7, 7, 8][level])
    if (level === 11 || level === 17) assert.equal(count, level === 11 ? 7 : 6)
    if (level > 500 && req.mode === GameMode.Normal) assert.equal(count, level % 2 ? 9 : 12)
    if (level >= 11) assert.equal(!!(b.flags & Flags.Question), (level - 11) % 3 === 0)
    if (level >= 10) replay({ ...req, magnet: true })
  }
  assert.equal(seen, 127)
  for (const level of [20, 30, 40, 55, 60, 90, 450]) {
    const b = replay({ level, mode: GameMode.Normal })
    assert.equal(b.tubes.filter((t) => !t.balls.length).length, level % 30 ? 2 : 3)
    assert.equal(
      b.tubes.filter((t) => t.balls.length).length,
      level < 30 ? 9 : level < 40 ? 10 : level < 55 ? 11 : 12,
    )
  }
})

test('All 17 top-down mask patterns restore exact first, second and bottom slot positions', () => {
  assert.equal(new Set(questionLayouts.map((pattern) => pattern.join('-'))).size, 17)
  questionLayouts.forEach((pattern, i) => {
    const b = replay({ level: 11 + 3 * i, mode: GameMode.Normal, flags: Flags.Question })
    for (const [j, tube] of b.tubes.entries()) {
      if (!tube.balls.length) continue
      const mask = tube.balls
        .map((ball) => (ball.hidden ? '1' : '0'))
        .reverse()
        .join('')
      assert.equal(mask, pattern[j % pattern.length])
    }
  })
})

test('Four vine milestones and all 128 flag combinations solve with their assigned modifiers', () => {
  for (const [i, level] of [5, 71, 89, 120].entries()) {
    assert.equal(replay(main(level)).tubes.filter((t) => t.vine).length, i + 1)
  }
  for (let flags = 0; flags < 128; flags++) {
    const b = replay({ level: 501 + (flags % 2), mode: GameMode.Normal, flags })
    assert.equal(b.flags, flags)
    assert.equal(b.tubes.filter((t) => t.vine).length, flags & Flags.Vine ? 4 : 0)
    assert.equal(b.tubes.filter((t) => t.curtain).length, flags & Flags.Curtain ? 1 : 0)
    assert.equal(
      b.tubes.some((t) => !!t.limit),
      !!(flags & Flags.LimitOut),
    )
    assert.equal(!!b.cookie, !!(flags & Flags.Cookie))
    const balls = b.tubes.flatMap((t) => t.balls)
    assert.equal(
      balls.some((ball) => !!ball.ice),
      !!(flags & Flags.Frozen),
    )
    assert.equal(
      balls.some((ball) => !!ball.hidden),
      !!(flags & Flags.Question),
    )
    const magnetic = b.tubes.findIndex((t) => t.balls.at(-1)?.magnet)
    assert.equal(magnetic >= 0, !!(flags & Flags.Magnet))
    if (magnetic >= 0) {
      const step = move(b, magnetic, b.tubes.length - 1)
      assert.equal(step.kind, 'magnet')
      assert.ok(step.wasTargetCompletedAfter)
    }
  }
  for (const colors of [4, 5, 6, 9, 10, 12])
    for (const depth of [6, 8] as const) {
      replay({ level: 120, mode: GameMode.Specified, depth, colors, flags: 127 })
    }
})

test('Calendar difficulty follows local day with identical boards across progression. Water preserves gameplay.', () => {
  for (const day of [1, 8, 9, 16, 17, 24, 25, 29, 31]) {
    const req = { mode: GameMode.DailyChallenge, level: 1, day: '2028-03-' + String(day).padStart(2, '0') }
    const b = replay(req)
    assert.equal(b.tubes.length, 7 + Math.floor((day - 1) / 8) * 2)
    assert.deepEqual(generate({ ...req, level: 937, seed: 123 }), b)
    assert.notDeepEqual(generate({ ...req, day: req.day.replace('03-', '07-') }), b)
  }
  assert.deepEqual(generate({ level: 34, mode: GameMode.SpecialWater }), generate(main(34)))
  assert.notDeepEqual(generate({ ...main(34), seed: 1 }), generate(main(34)))
  for (const level of [1, 420, 421, 840]) replay({ level, mode: GameMode.DailyChallenge })
  for (const level of [1, 1298, 2596]) replay({ level, mode: GameMode.Specified })
})

test('Feature requests keep their depth and explicit dimensions even on a tutorial level', () => {
  for (const depth of [4, 6, 8] as const) {
    const b = replay({
      level: 1,
      mode: depth === 4 ? GameMode.Normal : GameMode.Specified,
      depth,
      flags: 127,
      colors: 9,
      empty: 3,
    })
    assert.equal(b.tubes.length, 12)
    assert.ok(b.tubes.every((t) => t.capacity === depth))
  }
})

if (process.env.FULL_CATALOG === '1')
  test('Full offline catalog replay with and without streak magnets', () => {
    for (let level = 1; level <= catalogs.main; level++) {
      replay(main(level))
      if (level >= 10) replay({ ...main(level), magnet: true })
    }
    for (let level = 1; level <= catalogs.daily; level++) replay({ level, mode: GameMode.DailyChallenge })
    for (let index = 1; index <= catalogs.tall; index++)
      replay({ level: index * 5, mode: GameMode.Specified })
  })
