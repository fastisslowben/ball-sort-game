import type { Board, LevelRequest, RecordStep } from './contracts'
import { GameMode } from './contracts'
import { generate } from './levels'
import { completed } from './core/board'
import { feedback } from './systems'

export interface Turn {
  record: RecordStep
  combo: number
  lastFull: number
  stars: number
}
export interface Run {
  id: string
  request: LevelRequest
  board: Board
  initial: Board
  turns: Turn[]
  undo: number
  added: number
  elapsed: number
  cookie: boolean
  combo: number
  lastFull: number
  stars: number
  replaced: boolean
  result?: { coins: number; message: string; doubled?: boolean; skip?: boolean }
}
export function mainRequest(level: number, magnet: boolean, water = false): LevelRequest {
  return {
    level,
    mode: level % 5 === 0 ? GameMode.Specified : water ? GameMode.SpecialWater : GameMode.Normal,
    empty: level % 30 === 0 ? 3 : undefined,
    magnet,
  }
}
export function begin(request: LevelRequest, board: Board = generate(request)): Run {
  return {
    id: crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-'),
    request,
    board,
    initial: board,
    turns: [],
    undo: 5,
    added: 0,
    elapsed: 0,
    cookie: false,
    combo: 0,
    lastFull: -100,
    stars: 0,
    replaced: false,
  }
}
export function apply(r: Run, record: RecordStep) {
  const { combo, lastFull, stars } = r
  r.turns.push({ record, combo, lastFull, stars })
  r.board = record.after
  if (record.wasTargetCompletedAfter) {
    const finished = r.board.tubes.filter(completed).length
    const total = r.board.tubes.reduce((n, t) => n + t.balls.length, 0) / r.board.tubes[0].capacity
    r.combo = feedback(r.turns.length, lastFull, combo, finished / total)
    r.lastFull = r.turns.length
    r.stars += 3
  }
}
export function rewind(r: Run) {
  const turn = r.turns.pop()
  if (!turn) return
  const { record, combo, lastFull, stars } = turn
  // Added capacity is owned by this attempt, not by the move stack.
  const tubes = record.before.tubes.map((t, i) =>
    t.capacity === r.board.tubes[i].capacity
      ? t
      : { ...t, capacity: r.board.tubes[i].capacity, partial: r.board.tubes[i].partial },
  )
  for (const t of r.board.tubes.slice(tubes.length)) tubes.push({ ...t, balls: [] })
  r.board = { ...record.before, tubes }
  Object.assign(r, { combo, lastFull, stars })
  return { ...record, before: r.board }
}
export function append(r: Run, segments = false, free = false) {
  const tubes = r.board.tubes.slice()
  const cap = tubes[0].capacity
  const last = tubes.at(-1)!
  if (last.partial && segments) {
    const capacity = last.capacity + 1
    tubes[tubes.length - 1] = { ...last, capacity, partial: capacity < cap }
  } else {
    if (!free && r.added >= 2) return false
    if (!free) r.added++
    tubes.push({ balls: [], capacity: segments ? 1 : cap, partial: segments })
  }
  r.board = { ...r.board, tubes }
  return true
}
export class InFlightReservation {
  private busy = new Map<number, number>()
  until = 0
  reserve(s: RecordStep, start: number, duration: number) {
    const end = start + duration
    this.busy.set(s.fromTube, end)
    this.busy.set(s.toTube, end)
    this.until = Math.max(end, this.until)
  }
  locked(i: number, now: number) {
    return (this.busy.get(i) ?? 0) > now
  }
  clear() {
    this.busy.clear()
    this.until = 0
  }
}
