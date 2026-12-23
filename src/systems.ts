import type { Board, Skins } from './contracts'
import { type Growth, freshGrowth, localDay } from './growth'
import type { Run, Turn } from './run'
import { defaultSkins, skin } from './skins'

export interface Options {
  sound: boolean
  music: boolean
  vibration: boolean
  patterns: boolean
  auto: boolean
  water: boolean
  segments: boolean
}

export const defaults: Readonly<Options> = {
  sound: true,
  music: true,
  vibration: true,
  patterns: false,
  auto: false,
  water: false,
  segments: false,
}

export interface Ads {
  removed: boolean
  lastAd: number
  lastReward: number
  lastWins: number
  mock: 'ok' | 'cancel' | 'fail' | 'timeout'
}

export const IadsConfigV2 = {
  win_count: 5,
  show_gap_s: 60,
  rv_offtime: 60,
  win_gap: 0,
  show_beforenext: true,
  game_new: true,
  game_replay: true,
}

export function canAd(
  ads: Ads,
  wins: number,
  placement: 'next' | 'new' | 'replay',
  now: number,
  config = IadsConfigV2,
): boolean {
  const enabled = { next: config.show_beforenext, new: config.game_new, replay: config.game_replay }
  // Next observes the just-credited win. Replay and new see prior wins only.
  const priorWins = placement === 'next' ? wins - 1 : wins
  if (!enabled[placement] || ads.removed || priorWins < config.win_count) return false
  if (ads.lastReward && now - ads.lastReward < config.rv_offtime * 1000) return false
  if (
    ads.lastAd &&
    (now - ads.lastAd < config.show_gap_s * 1000 ||
      (config.win_gap > 0 && wins - ads.lastWins <= config.win_gap))
  )
    return false
  return true
}

/** Call only after a displayed interstitial or a successful reward grant. */
export function recordAd(ads: Ads, wins: number, now: number, reward: boolean) {
  if (reward) ads.lastReward = now
  else {
    ads.lastAd = now
    ads.lastWins = wins
  }
}

export const BehavioralFeedbackRules = { start_step: 8, completion_rate: 0.7, interval_steps: 3 }

/** Called once per newly completed tube, excluding pre-filled colors.
 * Short/tutorial boards may reach the completion gate before the step gate.
 * Keep the actual combo count, clamping only the voice and art to tier five.
 */
export function feedback(
  steps: number,
  previousStep: number,
  previousCombo: number,
  completion: number,
): number {
  const cfg = BehavioralFeedbackRules
  if (steps < 1 || (steps < cfg.start_step && completion < cfg.completion_rate)) return 0
  const gap = steps - previousStep
  return previousStep > 0 && gap > 0 && gap <= cfg.interval_steps ? previousCombo + 1 : 1
}

export interface Assist {
  level: number
  replays: number
  lastAt: number
  day: string
  count: number
  lockedLevel: number
  cursor: number
}

export const AddTubeConfig = {
  min_steps: 5,
  replays: 2,
  trigger_interval: 300,
  day_trigger_limit: 1,
}

/** The controller calls this on normal campaign replays only. Each strategy
 * shares the same daily allowance, cooldown and single-level offer lock.
 */
export function assist(
  s: Save,
  level: number,
  steps: number,
  now: number,
  strategy: 'tube' | 'change',
): 'tube' | 'change' | null {
  const a = s.difficultyAssistState
  const cfg = AddTubeConfig
  if (level !== a.level) {
    a.level = level
    a.replays = 0
  }
  const today = localDay(now)
  if (today > a.day) {
    a.day = today
    a.count = 0
  }
  if (steps < cfg.min_steps) return null
  a.replays++
  if (
    a.replays < cfg.replays ||
    a.lockedLevel === level ||
    today < a.day ||
    a.count >= cfg.day_trigger_limit ||
    (a.lastAt && now - a.lastAt < cfg.trigger_interval * 1000)
  )
    return null
  a.lastAt = now
  a.lockedLevel = level
  a.count++
  if (strategy === 'change') a.cursor++
  return strategy
}

export interface Save {
  schemaVersion: number
  userManualOverrides: Record<string, boolean>
  options: Options
  g: Growth
  skins: Skins
  ads: Ads
  difficultyAssistState: Assist
  run: Run | null
  main: Run | null
  calendar?: Run | null
  page: 'home' | 'play'
  notes: string
  rating: number
  [key: string]: unknown
}

type Raw = Record<string, unknown>
const object = (v: unknown): Raw =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {}
const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback)
function int(value: unknown, fallback = 0) {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : fallback
}
function bool(value: unknown, fallback = false) {
  if (value === true || value === 1 || value === '1' || value === 'true') return true
  if (value === false || value === 0 || value === '0' || value === 'false') return false
  return fallback
}
function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
}
function validDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function migrateGrowth(raw: Raw, skins: Skins): Growth {
  const original = object(raw.g)
  const g = freshGrowth()
  g.level = Math.max(1, int(original.level ?? raw.level ?? raw.currentLevel, 1))
  g.coins = int(original.coins ?? raw.coins)
  g.wins = int(original.wins ?? raw.wins, g.level - 1)
  for (const key of [
    'streak',
    'tubes',
    'shuffles',
    'bonusUndo',
    'gems',
    'coinProgress',
    'checkDays',
    'spins',
  ] as const) {
    g[key] = int(original[key] ?? raw[key], g[key])
  }
  g.lastCheck = validDay(original.lastCheck) ? original.lastCheck : ''
  g.spinDay = validDay(original.spinDay) ? original.spinDay : ''
  g.crowns = [...new Set(strings(original.crowns ?? raw.crowns).filter(validDay))]
  g.claimedSessionIds = [...new Set(strings(original.claimedSessionIds ?? raw.claimedSessionIds))]
  g.owned = [
    ...new Set([
      ...g.owned,
      ...strings(original.owned),
      ...strings(raw.owned),
      ...strings(raw.unlockedSkins),
      ...Object.values(skins),
    ]),
  ]
  for (const key of ['daily', 'weekly'] as const) {
    const race = object(original[key])
    if (
      validDay(race.period) &&
      int(race.tier, 6) < 6 &&
      typeof race.tier === 'number' &&
      Array.isArray(race.bots) &&
      race.bots.length === 49
    ) {
      g[key] = {
        period: race.period,
        tier: race.tier,
        score: int(race.score),
        bots: race.bots.map((v) => int(v)),
        slot: int(race.slot),
        lastActive: int(race.lastActive),
        notice: str(race.notice),
      }
    }
  }
  const previous = object(original.previousCheck)
  if (validDay(previous.day)) g.previousCheck = { day: previous.day, days: int(previous.days) }
  return g
}

const optionKeys = Object.keys(defaults) as (keyof Options)[]

/** Server defaults may change between launches, never overriding a manual toggle. */
export function applyDefaults(s: Save, values: Partial<Options>) {
  for (const key of optionKeys) {
    const value = values[key]
    if (s.userManualOverrides[key] !== true && value !== undefined) s.options[key] = value
  }
}

export function override(s: Save, key: keyof Options, value: boolean) {
  s.options[key] = value
  s.userManualOverrides[key] = true
  save(s)
}

function v1to2(raw: Raw): Raw {
  const { wholeTubeState, ...other } = raw
  return {
    ...other,
    schemaVersion: 2,
    difficultyAssistState:
      raw.difficultyAssistState ??
      (typeof wholeTubeState === 'object' ? wholeTubeState : { replays: int(wholeTubeState) }),
  }
}

function v2to3(raw: Raw): Raw {
  // Some transitional v2 saves retained the v1 assist field.
  if ('wholeTubeState' in raw) raw = v1to2(raw)
  const options = { ...object(raw.settings), ...object(raw.options) }
  const overrides = { ...object(raw.userManualOverrides) }
  const old: Partial<Record<keyof Options, unknown>> = {
    sound: raw.sound_on ?? options.sound_on,
    music:
      raw.music_on ??
      object(raw.music_config).enable ??
      options.music_on ??
      object(options.music_config).enable,
    vibration: raw.vibration_on ?? options.vibration_on,
    patterns: raw.colorblind,
    auto: raw.autoImport,
  }
  for (const key of optionKeys) {
    options[key] ??= old[key] ?? raw[key]
    // v1/v2 didn't always persist override flags. Protect an explicit old
    // preference unless a supplied flag says it came from a default.
    const alias = key === 'music' ? 'music_config.enable' : key + '_on'
    overrides[key] ??= overrides[alias] ?? options[key] !== undefined
  }
  return { ...raw, schemaVersion: 3, options, userManualOverrides: overrides }
}

function inRange(n: unknown, min: number, max: number): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max
}

function readBoard(value: unknown): Board | null {
  const b = value as Board | null
  if (!Array.isArray(b?.tubes) || b.tubes.length < 2) return null
  // Missing flags in legacy snapshots mean classic rules. All modifiers
  // must fit the solver's packed key and the renderer's available stages.
  const flags = b.flags === undefined ? 0 : b.flags
  if (!inRange(flags, 0, 127) || (b.cookie !== undefined && !inRange(b.cookie, 1, 13))) return null
  const ids = new Set<string>()
  for (const t of b.tubes) {
    if (
      !Array.isArray(t?.balls) ||
      !inRange(t.capacity, 1, 9) ||
      (t.limit !== undefined && !inRange(t.limit, 0, 4)) ||
      t.balls.length > t.capacity
    )
      return null
    for (const ball of t.balls) {
      if (
        typeof ball?.id !== 'string' ||
        ids.has(ball.id) ||
        !inRange(ball.color, 1, 13) ||
        (ball.ice !== undefined && !inRange(ball.ice, 0, 2))
      )
        return null
      ids.add(ball.id)
    }
  }
  return ids.size > 0 ? { ...b, flags } : null
}

function readTurn(turn: Turn, tubeCount: number): Turn | null {
  const record = turn?.record
  const before = readBoard(record?.before)
  const after = readBoard(record?.after)
  if (!before || !after || before.tubes.length > tubeCount || after.tubes.length !== before.tubes.length)
    return null
  const index = (n: unknown) => inRange(n, 0, before.tubes.length - 1)
  const { fromTube: from, toTube: to, count, kind, magnetSnapshot, shuffleSnapshot } = record
  if (
    !index(from) ||
    !index(to) ||
    !inRange(record.colorId, 1, 13) ||
    !Array.isArray(record.unlockedVineTubeIds) ||
    !record.unlockedVineTubeIds.every(index) ||
    !Array.isArray(record.unlockedCurtainTubeIds) ||
    !record.unlockedCurtainTubeIds.every(index) ||
    !Array.isArray(record.revealedQuestionBallIds) ||
    !record.revealedQuestionBallIds.every((id) => typeof id === 'string') ||
    !Array.isArray(record.thawedFrozenDeltas) ||
    !record.thawedFrozenDeltas.every((d) => typeof d?.ballId === 'string' && inRange(d.prevIce, 1, 2)) ||
    (record.limitOutTubeId !== undefined && record.limitOutTubeId !== from) ||
    !Number.isSafeInteger(turn.lastFull) ||
    !Number.isSafeInteger(turn.combo) ||
    !Number.isSafeInteger(turn.stars)
  )
    return null
  if (kind === 'shuffle') {
    if (
      from !== to ||
      count !== 0 ||
      shuffleSnapshot?.tubeIndex !== from ||
      !Array.isArray(shuffleSnapshot.prevUnfrozenOrder)
    )
      return null
  } else {
    if (from === to || !inRange(count, 1, before.tubes[from].balls.length)) return null
    if (kind === 'magnet') {
      if (
        !Array.isArray(magnetSnapshot) ||
        !magnetSnapshot.length ||
        !magnetSnapshot.every(
          (m) =>
            index(m?.fromTube) &&
            inRange(m.fromSlot, 0, before.tubes[m.fromTube].balls.length - 1) &&
            before.tubes[m.fromTube].balls[m.fromSlot].id === m.ballId,
        )
      )
        return null
    } else if (kind !== 'move' || magnetSnapshot !== undefined) return null
    if (
      before.tubes[to].balls.length + count + (magnetSnapshot?.length ?? 0) !==
      after.tubes[to].balls.length
    )
      return null
  }
  return { ...turn, record: { ...record, before, after } }
}

// A damaged undo record must not make a valid current board unplayable.
function readRun(value: unknown): Run | null {
  const r = value as Run | null
  const board = readBoard(r?.board)
  const initial = readBoard(r?.initial)
  if (
    !r ||
    !str(r.id) ||
    !board ||
    !initial ||
    !Number.isSafeInteger(r.request?.level) ||
    r.request.level < 1 ||
    ![1, 2, 3, 4].includes(r.request.mode) ||
    ((r.request.mode === 3 || r.request.day !== undefined) && !validDay(r.request.day))
  )
    return null
  const turns: Turn[] = []
  for (const entry of Array.isArray(r.turns) ? r.turns : []) {
    const turn = readTurn(entry, board.tubes.length)
    if (!turn) {
      turns.length = 0
      break
    }
    turns.push(turn)
  }
  return {
    ...r,
    initial,
    board,
    turns,
    undo: int(r.undo),
    added: int(r.added),
    elapsed: Number.isFinite(r.elapsed) ? Math.max(0, r.elapsed) : 0,
    stars: int(r.stars),
    combo: int(r.combo),
    lastFull: int(r.lastFull, -100),
    cookie: bool(r.cookie),
    replaced: bool(r.replaced),
  }
}

export function migrate(value: unknown): Save {
  let raw = object(value)
  if (int(raw.schemaVersion) < 2) raw = v1to2(raw)
  if (int(raw.schemaVersion) < 3) raw = v2to3(raw)
  const userManualOverrides: Record<string, boolean> = {}
  const options = { ...defaults }
  for (const key of optionKeys) {
    userManualOverrides[key] = bool(object(raw.userManualOverrides)[key])
    if (userManualOverrides[key]) options[key] = bool(object(raw.options)[key], defaults[key])
  }
  const skins = { ...defaultSkins }
  for (const key of Object.keys(skins) as (keyof Skins)[]) {
    const name = 'selected' + key[0].toUpperCase() + key.slice(1)
    const selected = object(raw.skins)[key] ?? raw[name] ?? raw[key] ?? raw[key + 'Id']
    const id = int(selected, -1) > 0 ? key.toUpperCase() + '_' + selected : str(selected)
    skins[key] = skin(id, key).id
  }
  const g = migrateGrowth(raw, skins)
  const ad = object(raw.ads)
  const a = object(raw.difficultyAssistState)
  const run = readRun(raw.run)
  const main = readRun(raw.main)
  return {
    ...raw,
    schemaVersion: 3,
    userManualOverrides,
    options,
    g,
    skins,
    ads: {
      removed: bool(ad.removed ?? raw.remove_ads),
      lastAd: int(ad.lastAd),
      lastWins: int(ad.lastWins),
      lastReward: int(ad.lastReward),
      mock: ad.mock === 'fail' || ad.mock === 'cancel' || ad.mock === 'timeout' ? ad.mock : 'ok',
    },
    difficultyAssistState: {
      ...a,
      level: int(a.level, g.level),
      replays: int(a.replays ?? a.replayCount),
      lastAt: int(a.lastAt),
      day: validDay(a.day) ? a.day : '',
      count: int(a.count),
      lockedLevel: int(a.lockedLevel),
      cursor: int(a.cursor),
    },
    run,
    main,
    calendar: readRun(raw.calendar),
    page: raw.page === 'play' && run ? 'play' : 'home',
    notes: str(raw.notes),
    rating: Math.min(5, int(raw.rating)),
  }
}

const storageKey = 'moon-marbles'
let snapshot: string | null = null
let memoryOnly = false

export function save(s: Save): boolean {
  snapshot = JSON.stringify(s)
  try {
    localStorage.setItem(storageKey, snapshot)
    memoryOnly = false
    return true
  } catch {
    // Storage may be disabled or full, including under file://.
    memoryOnly = true
    return false
  }
}

export function load(): Save {
  try {
    const value = memoryOnly ? snapshot : localStorage.getItem(storageKey)
    if (!value) return migrate(null)
    const parsed = JSON.parse(value)
    const state = migrate(parsed)
    if (int(object(parsed).schemaVersion) < 3) save(state)
    else snapshot = value
    return state
  } catch {
    return migrate(snapshot ? JSON.parse(snapshot) : null)
  }
}
