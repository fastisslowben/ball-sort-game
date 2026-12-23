import test from 'node:test'
import assert from 'node:assert/strict'
import {
  IadsConfigV2,
  applyDefaults,
  assist,
  canAd,
  defaults,
  feedback,
  load,
  migrate,
  override,
  recordAd,
  save,
} from '../src/systems'
import { leaderboard, settle, tickGrowth } from '../src/growth'
import { defaultSkins } from '../src/skins'
import { move } from '../src/core/board'
import { solve } from '../src/core/solver'
import { shuffle } from '../src/core/shuffle'
import { apply, begin, mainRequest, rewind } from '../src/run'

const start = new Date(2026, 11, 24, 12).getTime()

test('BehavioralFeedbackRules: tutorial, progress and step gates, 3-step inclusivity, 5+ and reset', () => {
  assert.equal(feedback(0, -100, 0, 1), 0)
  assert.equal(feedback(1, -100, 0, 1), 1)
  assert.equal(feedback(7, -100, 0, 0.699), 0)
  assert.equal(feedback(7, -100, 0, 0.7), 1)
  assert.equal(feedback(8, -100, 0, 0.1), 1)
  let step = 0
  let combo = 0
  for (const [index, next] of [8, 9, 11, 14, 15, 18].entries()) {
    combo = feedback(next, step, combo, 0.5)
    assert.equal(combo, index + 1)
    step = next
  }
  assert.equal(feedback(22, step, combo, 1), 1)
})

test('IadsConfigV2: first Next after six, Replay after five, strict 60s interstitial cooldown', () => {
  const { ads } = migrate(null)
  for (let wins = 0; wins <= 5; wins++) {
    assert.equal(canAd(ads, wins, 'next', start), false)
    assert.equal(canAd(ads, wins, 'replay', start), wins === 5)
    assert.equal(canAd(ads, wins, 'new', start), wins === 5)
  }
  assert.ok(canAd(ads, 6, 'next', start))
  recordAd(ads, 6, start, false)
  assert.equal(canAd(ads, 7, 'next', start + 59_999), false)
  assert.ok(canAd(ads, 8, 'next', start + 60_000))
  assert.equal(canAd(ads, 7, 'next', start + 120_000, { ...IadsConfigV2, win_gap: 1 }), false)
  assert.ok(canAd(ads, 8, 'next', start + 120_000, { ...IadsConfigV2, win_gap: 1 }))
  assert.equal(canAd(ads, 8, 'replay', start + 120_000, { ...IadsConfigV2, game_replay: false }), false)
})

test('IadsConfigV2: reward after five clears no ad history, 30s and 59.999s blocked; remove-ads', () => {
  const s = migrate(null)
  recordAd(s.ads, 5, start, true)
  const { ads } = migrate(JSON.parse(JSON.stringify(s)))
  assert.equal(ads.lastAd, 0)
  for (const elapsed of [0, 30_000, 59_999]) {
    assert.equal(canAd(ads, 6, 'next', start + elapsed), false)
  }
  assert.ok(canAd(ads, 6, 'next', start + 60_000))
  recordAd(ads, 6, start + 60_000, false)
  recordAd(ads, 7, start + 80_000, true)
  assert.equal(ads.lastWins, 6)
  assert.equal(canAd(ads, 8, 'next', start + 120_000), false)
  ads.removed = true
  for (const placement of ['next', 'replay', 'new'] as const)
    assert.equal(canAd(ads, 8, placement, start + 180_000), false)
  recordAd(ads, 8, start + 180_000, true)
  assert.equal(ads.lastReward, start + 180_000)
})

test('SaveMigration: v1 → v2 → v3 preserves old counts, selected premium theme, unlocks and manual config', () => {
  const legacy = {
    schemaVersion: 1,
    currentLevel: '29',
    coins: '108',
    tubes: '0',
    themeId: 3,
    wholeTubeState: { replayCount: '1', lastAt: start },
    unlockedSkins: ['TUBE_11', 'BALL_13'],
    claimedSessionIds: ['won-28'],
    vibration_on: 0,
    music_config: { enable: 'false' },
    remove_ads: 1,
  }
  const s = migrate(legacy)
  assert.equal(s.schemaVersion, 3)
  assert.equal('wholeTubeState' in s, false)
  assert.equal(s.difficultyAssistState.replays, 1)
  assert.equal(s.difficultyAssistState.level, 29)
  assert.equal(s.difficultyAssistState.lastAt, start)
  assert.deepEqual([s.g.level, s.g.coins, s.g.wins, s.g.tubes], [29, 108, 28, 0])
  assert.ok(['THEME_3', 'TUBE_11', 'BALL_13'].every((id) => s.g.owned.includes(id)))
  assert.equal(s.skins.theme, 'THEME_3')
  assert.equal(s.ads.removed, true)
  assert.deepEqual(s.options, { ...defaults, vibration: false, music: false })
  applyDefaults(s, { music: true, vibration: true })
  assert.equal(s.options.music, false)
  assert.equal(s.options.vibration, false)
  assert.deepEqual(settle(s.g, 'won-28', 1, 28, '', start, false), { coins: 0, message: 'Unavailable' })
  assert.deepEqual(migrate(JSON.parse(JSON.stringify(s))), s)
  assert.equal(legacy.schemaVersion, 1)
})

test('SaveMigration: v2 keeps nested values while default changes honor manual flags', () => {
  const transitional = migrate({
    schemaVersion: 2,
    wholeTubeState: '3',
    settings: { music_config: { enable: 0 } },
  })
  assert.equal(transitional.difficultyAssistState.replays, 3)
  assert.equal(transitional.options.music, false)
  assert.equal('wholeTubeState' in transitional, false)
  const s = migrate({
    schemaVersion: 2,
    g: { level: 20, owned: ['BALL_8'] },
    skins: { tube: 'TUBE_2', ball: 'BALL_8' },
    options: { music: false, sound: false },
    userManualOverrides: { music: false, sound: true },
    difficultyAssistState: { cursor: 4 },
    ads: { mock: 'timeout' },
  })
  assert.equal(s.options.music, defaults.music)
  assert.equal(s.options.sound, false)
  assert.equal(s.skins.tube, 'TUBE_2')
  assert.equal(s.skins.ball, 'BALL_8')
  assert.equal(s.difficultyAssistState.cursor, 4)
  tickGrowth(s.g, start)
  settle(s.g, 'win-20', 1, 20, '', start, false, 9)
  const persisted = JSON.parse(JSON.stringify(s))
  assert.deepEqual(migrate(persisted), persisted)
})

test('SaveMigration: invalid leaderboard periods, bad date labels and impossible dates are isolated', () => {
  const invalid = { bots: Array(49).fill(0), tier: 1, period: 'not-a-date' }
  const s = migrate({
    schemaVersion: 3,
    g: {
      level: 21,
      coins: 128,
      daily: invalid,
      weekly: { ...invalid, period: '2026-02-30' },
      lastCheck: '2025-02-29',
      spinDay: '12/24',
      crowns: ['2024-02-29', '2025-02-29'],
    },
  })
  assert.equal(s.g.daily, undefined)
  assert.equal(s.g.weekly, undefined)
  assert.equal(s.g.coins, 128)
  assert.deepEqual(s.g.crowns, ['2024-02-29'])
  assert.ok(leaderboard(s.g, false, start).ends > start)
  assert.ok(leaderboard(s.g, true, start).ends > start)
})

test('SaveMigration: malformed input falls back; valid board, result and turns survive reload', () => {
  const damaged = migrate({
    schemaVersion: 3,
    g: { level: -1, coins: NaN, tubes: null },
    page: 'play',
    run: { board: { tubes: [] } },
    skins: { tube: 'BALL_15' },
    ads: { mock: 'other' },
  })
  assert.equal(damaged.g.level, 1)
  assert.equal(damaged.g.coins, 0)
  assert.equal(damaged.g.tubes, 2)
  assert.equal(damaged.page, 'home')
  assert.equal(damaged.run, null)
  assert.deepEqual(damaged.skins, defaultSkins)
  assert.equal(damaged.ads.mock, 'ok')
  const initial = {
    flags: 0,
    tubes: [[1], [2, 3, 4]].map((ids) => ({
      capacity: 4,
      balls: ids.map((id) => ({ id: String(id), color: 1 })),
    })),
  }
  const record = move(initial, 0, 1)
  const run = {
    id: 'run-1',
    request: { level: 1, mode: 1 },
    initial,
    board: record.after,
    turns: [{ record, combo: 0, lastFull: -100, stars: 0 }],
    combo: 1,
    lastFull: 1,
    stars: 3,
    cookie: false,
    replaced: false,
    elapsed: 112.1,
    undo: 5,
    added: 0,
    result: { coins: 10, message: '', doubled: true },
  }
  const s = migrate({ schemaVersion: 3, page: 'play', run })
  assert.equal(s.page, 'play')
  assert.deepEqual(s.run, run)
  const partial = migrate({ ...s, run: { ...run, turns: [null] } })
  assert.deepEqual(partial.run?.board, run.board)
  assert.deepEqual(partial.run?.turns, [])
})

test('SaveMigration: one-time migration, explicit switches restored after restart, memory fallback', (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  })
  let stored = JSON.stringify({ schemaVersion: 1, level: 13, wholeTubeState: 2, selectedTheme: 'THEME_2' })
  let writes = 0
  let full = false
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem(key: string) {
        assert.equal(key, 'moon-marbles')
        return stored
      },
      setItem(key: string, value: string) {
        assert.equal(key, 'moon-marbles')
        if (full) throw new Error('quota')
        stored = value
        writes++
      },
    },
  })
  const s = load()
  assert.equal(JSON.parse(stored).schemaVersion, 3)
  assert.equal(load().difficultyAssistState.replays, 2)
  assert.equal(writes, 1)
  override(s, 'patterns', true)
  override(s, 'patterns', false)
  const reloaded = load()
  applyDefaults(reloaded, { patterns: true, auto: true })
  assert.equal(reloaded.options.patterns, false)
  assert.equal(reloaded.userManualOverrides.patterns, true)
  assert.equal(reloaded.options.auto, true)
  stored = '{'
  assert.equal(load().skins.theme, 'THEME_2')
  s.g.coins = 200
  full = true
  assert.equal(save(s), false)
  s.g.coins++
  assert.equal(load().g.coins, 200)
  full = false
  assert.equal(save(s), true)
  assert.equal(JSON.parse(stored).g.coins, 201)
})

test('DifficultyAssist: valid replays, same-level lock, local midnight, 300s cooldown and change cursor', () => {
  const s = migrate(null)
  const t = new Date(2026, 11, 24, 23, 59).getTime()
  assert.equal(assist(s, 11, 4, t, 'tube'), null)
  assert.equal(assist(s, 11, 5, t, 'tube'), null)
  assert.equal(assist(s, 11, 5, t, 'tube'), 'tube')
  assert.equal(assist(s, 11, 6, t + 120_000, 'tube'), null)
  assert.equal(assist(s, 12, 5, t + 120_000, 'change'), null)
  assert.equal(assist(s, 12, 5, t + 299_999, 'change'), null)
  assert.equal(assist(s, 12, 5, t + 300_000, 'change'), 'change')
  assert.equal(s.difficultyAssistState.cursor, 1)
  assert.equal(assist(s, 13, 5, t + 600_000, 'tube'), null)
  assert.equal(assist(s, 13, 5, t + 600_000, 'tube'), null)
  assert.equal(assist(s, 13, 5, t + 86_460_000, 'tube'), 'tube')
  assert.equal(s.difficultyAssistState.day, '2026-12-26')
})

function firstMove() {
  const run = begin({ level: 2, mode: 1 })
  apply(run, move(run.board, 0, 2))
  return JSON.parse(JSON.stringify(run))
}

test('SaveMigration: missing flags normalize to zero for solver and undo across all board snapshots', () => {
  const run = firstMove()
  const { before, after } = run.turns[0].record
  for (const board of [run.initial, run.board, before, after]) delete board.flags
  const migrated = migrate({ run }).run!
  assert.equal(run.board.flags, undefined)
  assert.equal(migrated.initial.flags, 0)
  assert.equal(migrated.board.flags, 0)
  assert.equal(migrated.turns[0].record.after.flags, 0)
  assert.doesNotThrow(() => solve(migrated.board))
  assert.equal(rewind(migrated)?.before.flags, 0)
  assert.equal(solve(migrated.board).status, 'Solvable')
})

test('SaveMigration: invalid packed modifier ranges isolate a run without losing progress', () => {
  const run = firstMove()
  for (const [obj, key, max] of [
    [run.board, 'flags', 127],
    [run.board, 'cookie', 13],
    [run.board.tubes[0], 'limit', 4],
    [run.board.tubes[0].balls[0], 'ice', 2],
  ] as const) {
    for (const invalid of [-1, max + 1, 1.1, '1', null]) {
      obj[key] = invalid
      const state = migrate({ g: { level: 24 }, page: 'play', run })
      assert.equal(state.run, null)
      assert.equal(state.page, 'home')
      assert.equal(state.g.level, 24)
    }
    obj[key] = max
    assert.ok(migrate({ run }).run)
    delete obj[key]
  }
})

test('SaveMigration: incomplete undo metadata clears entire history while keeping board and inventory', () => {
  const run = firstMove()
  apply(run, shuffle(run.board, 1)!)
  assert.equal(migrate({ run }).run?.turns.length, 2)
  for (const key of [
    'unlockedVineTubeIds',
    'unlockedCurtainTubeIds',
    'thawedFrozenDeltas',
    'revealedQuestionBallIds',
  ]) {
    const copy = structuredClone(run)
    delete copy.turns[0].record[key]
    const restored = migrate({ run: copy }).run!
    assert.deepEqual(restored.board, run.board)
    assert.deepEqual(restored.turns, [])
    assert.equal(restored.undo, run.undo)
    assert.equal(rewind(restored), undefined)
  }
  const record = run.turns[0].record
  record.kind = 'magnet'
  record.magnetSnapshot = [{ ballId: 'unknown', fromTube: 1, fromSlot: 8 }]
  assert.deepEqual(migrate({ run }).run?.turns, [])
})

test('SaveMigration: active, parked and calendar sessions accept real dates only', () => {
  const run = firstMove()
  run.request.mode = 3
  for (const day of [undefined, null, '2026-02-29', '2026-12-24<strong>', 20261224]) {
    run.request.day = day
    const s = migrate({ run, main: run, calendar: run })
    assert.equal(s.run, null)
    assert.equal(s.main, null)
    assert.equal(s.calendar, null)
  }
  run.request.day = '2024-02-29'
  assert.equal(migrate({ calendar: run }).calendar?.request.day, '2024-02-29')
})

test('SaveMigration: all seven modifiers retain valid undo history through level 100', () => {
  let flags = 0
  for (let level = 1; level <= 100; level++) {
    const run = begin(mainRequest(level, level >= 10 && level % 4 === 0))
    flags |= run.board.flags
    const solution = solve(run.board)
    assert.equal(solution.status, 'Solvable')
    for (const { from, to } of solution.path) apply(run, move(run.board, from, to))
    const restored = migrate(JSON.parse(JSON.stringify({ run }))).run
    assert.ok(restored)
    assert.equal(restored.turns.length, solution.path.length)
    while (restored.turns.length) rewind(restored)
    assert.deepEqual(JSON.parse(JSON.stringify(restored.board)), JSON.parse(JSON.stringify(run.initial)))
  }
  assert.equal(flags, 127)
})
