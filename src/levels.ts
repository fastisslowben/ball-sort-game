import { Flags, GameMode, type Board, type LevelRequest, type Tube } from './contracts'
import { completed } from './core/board'
import { solve } from './core/solver'

export const catalogs = { main: 15099, tall: 2596, daily: 840, volume: 420 } as const

/** Main-line modifiers stack at coincidences. Extra magnets are independent of this schedule. */
export function flagsFor(level: number): number {
  let flags = Flags.None
  if (level >= 11 && (level - 11) % 3 === 0) flags |= Flags.Question
  if (level === 5 || level === 71 || level === 89 || (level >= 16 && (level % 13 === 3 || level % 30 === 0)))
    flags |= Flags.Vine
  if (level >= 13 && level % 17 === 13) flags |= Flags.Curtain
  if (level >= 18 && level % 12 === 6) flags |= Flags.Frozen
  if (level >= 10 && level % 9 === 1) flags |= Flags.Cookie
  if (level >= 24 && level % 14 === 10) flags |= Flags.LimitOut
  if (level >= 27 && level % 23 === 4) flags |= Flags.Magnet
  return flags
}

function mainColors(n: number) {
  if (n <= 8) return [0, 1, 2, 3, 3, 5, 6, 7, 7][n]
  if (n < 20) return [8, 8, 7, 8, 7, 6, 7, 8, 6, 7, 8][n - 9]
  if (n > 500) return n % 2 ? 9 : 12
  const ceiling = n < 30 ? 9 : n < 40 ? 10 : n < 55 ? 11 : 12
  return ceiling - (n % 7 === 0 ? 1 : 0)
}

function parameters(r: LevelRequest) {
  const daily = r.mode === GameMode.DailyChallenge,
    tall = r.mode === GameMode.Specified
  const level = Math.max(1, Math.trunc(r.level))
  const flags = (r.flags ?? (daily ? 0 : flagsFor(level))) | (r.magnet ? Flags.Magnet : 0)
  const capacity = r.depth ?? (tall ? (Math.ceil(level / 5) % 2 ? 6 : 8) : 4)
  const day = r.day ? Number(r.day.slice(-2)) : ((level - 1) % 31) + 1
  let colors = daily ? 5 + 2 * Math.floor((day - 1) / 8) : mainColors(level)
  if (tall) colors = Math.max(capacity === 6 ? 5 : 4, Math.min(capacity === 6 ? 10 : 12, colors))
  if (flags && level < 5 && !daily) colors = 5
  colors = r.colors ?? colors
  const empty = r.empty ?? (daily || tall ? 2 : colors === 2 ? 1 : level <= 500 && level % 30 === 0 ? 3 : 2)
  if (
    !Number.isInteger(colors) ||
    colors < 1 ||
    colors > 12 ||
    !Number.isInteger(empty) ||
    empty < 1 ||
    empty > 3
  )
    throw new RangeError('Invalid puzzle dimensions')
  // Daily identity ignores user progress, locale and time zone. Undated catalog requests
  // use two volumes of 420 puzzles. A water skin keeps the original gameplay seed.
  const key = daily ? 'D' + (r.day || level) : (tall ? 'T' : 'N') + level + '-' + (r.seed ?? 0)
  return { colors, capacity, level, empty, flags, key, daily, tall }
}

function randomFor(key: string) {
  let state = 5381
  for (const c of key) state = (Math.imul(state, 33) ^ c.charCodeAt(0)) >>> 0
  function int(max: number) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return Math.floor((state / 4294967296) * max)
  }
  function mix<T>(a: T[]) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = int(i + 1)
      ;[a[i], a[j]] = [a[j], a[i]]
    }
    return a
  }
  return { int, mix }
}
type Random = ReturnType<typeof randomFor>
type Params = ReturnType<typeof parameters>
const range = (length: number) => Array.from({ length }, (_, i) => i)

function tube(row: number[], capacity: number, index: number): Tube {
  return { capacity, balls: row.map((color, j) => ({ id: index + '-' + j, color })) }
}

// Independent per-column permutations conserve multiplicities. On tall boards, deal
// packets of variable size to keep the total number of moves comfortable.
function deal(colors: number[], capacity: number, rng: Random) {
  const rows: number[][] = colors.map(() => [])
  const cuts =
    capacity === 4
      ? [1, 2, 3]
      : rng
          .mix(range(capacity - 1))
          .slice(0, 3 + rng.int(2))
          .map((i) => i + 1)
          .sort((a, b) => a - b)
  for (const end of [...cuts, capacity]) {
    const column = rng.mix([...colors])
    rows.forEach((row, i) => {
      while (row.length < end) row.push(column[i])
    })
  }
  return rows
}

// Low-branching reserve layouts are composed of disjoint two- and three-colour
// cycles. Unsealing the first cycle releases enough tubes to start the next.
function cycles(colors: number[], capacity: number, stair = false) {
  // A chain requiring only the first two tubes free, including the magnet colour.
  if (stair)
    return colors.map((c, i) => [...Array<number>(capacity - 1).fill(c), colors[(i + 1) % colors.length]])
  const rows: number[][] = []
  for (let base = 0; base < colors.length;) {
    const left = colors.length - base
    const size = left === 4 || left === 2 ? 2 : 3
    const packets =
      size === 2 && capacity === 8 && base > 0
        ? [1, 7]
        : colors.length === 12 && left <= 6
          ? [2, 1, capacity - 3]
          : [1, 1, capacity - 3, 1]
    for (let i = 0; i < size; i++)
      rows.push(packets.flatMap((count, j) => Array<number>(count).fill(colors[base + ((i + j) % size)])))
    base += size
  }
  return rows
}

// Each string is a top-down mask for a successive tube in the repeating pattern.
export const questionLayouts = [
  ['0111'],
  ['0101'],
  ['0100'],
  ['0010'],
  ['0001'],
  ['0110'],
  ['0011'],
  ['0101', '0010'],
  ['0001', '0011', '0111'],
  ['0100', '0010', '0001'],
  ['0110', '0011'],
  ['0111', '0000'],
  ['0011', '0100', '0001'],
  ['0101', '0111'],
  ['0100', '0000', '0001'],
  ['0110', '0100', '0010', '0011'],
  ['0111', '0011', '0001', '0011'],
] as const

function decorate(p: Params, rows: number[][], rng: Random, reserve: boolean): Board | undefined {
  const { capacity, colors, level, empty, flags } = p
  const b: Board = { tubes: rows.map((row, i) => tube(row, capacity, i)), flags }
  const { tubes } = b
  if (tubes.some(completed)) return
  const curtain = Number(!!(flags & Flags.Curtain))
  const vines =
    flags & Flags.Vine
      ? Math.min(colors - 2 - curtain, level >= 120 ? 4 : level >= 89 ? 3 : level >= 71 ? 2 : 1)
      : 0
  const open = colors - vines - curtain
  for (let i = open; i < colors - curtain; i++) tubes[i].vine = true
  if (curtain) tubes[colors - 1].curtain = true
  if (flags & Flags.Question) {
    const pattern = questionLayouts[Math.floor(Math.max(0, level - 11) / 3) % questionLayouts.length]
    tubes.forEach(({ balls }, i) => {
      const mask = pattern[i % pattern.length]
      balls.forEach((ball, j) => {
        if (j !== balls.length - 1 && mask[(capacity - 1 - j) % mask.length] === '1') ball.hidden = true
      })
    })
  }
  let magneticColor = 0
  if (flags & Flags.Magnet) {
    // Reward magnets should work on turn one. Don't put any of that colour behind a lock.
    const options = range(open).filter((i) => {
      const color = rows[i][capacity - 1]
      return !rows.slice(open).some((row) => row.includes(color)) && rows[i][capacity - 2] !== color
    })
    if (!options.length) return
    const magnet = tubes[options[reserve ? 0 : rng.int(options.length)]].balls[capacity - 1]
    magnet.magnet = true
    magneticColor = magnet.color
  }
  if (flags & Flags.Frozen) {
    const ice = tubes.slice(0, open).findLast((t) => t.balls[capacity - 1].color !== magneticColor)
    if (!ice) return
    ice.balls[capacity - 1].ice = 2
  }
  if (flags & Flags.LimitOut) tubes[open - 1].limit = reserve ? 4 : 2 + rng.int(3)
  if (flags & Flags.Cookie) b.cookie = 1 + rng.int(colors)
  for (let i = 0; i < empty; i++) tubes.push({ capacity, balls: [] })
  return b
}

/**
 * Every normal move removes at most one contiguous colour run. For a magnet,
 * project its entire colour out of every state. Magnetic attraction then leaves
 * this projection unchanged. At least one move of that colour itself is needed.
 */
export function lowerBound(b: Board): number {
  const omit = b.tubes.flatMap((t) => t.balls).find((ball) => ball.magnet)?.color
  const colors = new Set<number>()
  let runs = 0
  for (const { balls } of b.tubes) {
    let last = 0
    for (const { color } of balls) {
      if (color === omit) continue
      colors.add(color)
      if (color !== last) runs++
      last = color
    }
  }
  return runs - colors.size + Number(!!omit)
}

export function generate(req: LevelRequest): Board {
  const p = parameters(req)
  const { colors, capacity, flags, key, level, empty } = p
  const late = !p.daily && !p.tall && level > 500 && capacity === 4 && (colors === 9 || colors === 12)
  for (let attempt = 0; attempt <= 11; attempt++) {
    const rng = randomFor(key + '-' + attempt)
    const palette = rng.mix(range(colors).map((i) => i + 1))
    const reserve = attempt >= 10
    let b: Board | undefined
    if (colors === 1) {
      b = { flags, tubes: [Array<number>(capacity - 1).fill(1), [1]].map((row, i) => tube(row, capacity, i)) }
    } else if (capacity === 4 && !flags && (colors === 2 || colors === 3)) {
      const script =
        colors === 2 ? ['1212', '2121'] : level === 3 ? ['1231', '2312', '3123'] : ['1213', '2321', '3132']
      const rows = script.map((row) => [...row].map(Number))
      b = { flags, tubes: rows.concat(range(empty).map(() => [])).map((row, i) => tube(row, capacity, i)) }
    } else {
      const rows = reserve ? cycles(palette, capacity, attempt === 11) : deal(palette, capacity, rng)
      b = decorate(p, rows, rng, reserve)
    }
    if (!b || (late && lowerBound(b) < 24)) continue
    // Short generation searches keep first paint fast. A timeout only rejects this
    // sub-seed, never labels the board a dead end. Reserve layouts have a larger search allowance.
    const solution = solve(b, reserve ? 1000 : 140)
    if (solution.status === 'Solvable' && (!late || solution.path.length <= 42)) return b
  }
  throw new Error('No validated board for ' + key)
}
