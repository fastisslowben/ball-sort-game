import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ABILITIES,
  TIERS,
  WHEEL,
  canRestore,
  canSkip,
  freshGrowth,
  leaderboard,
  localDay,
  monthProgress,
  qaReset,
  resetCheck,
  restartPenalty,
  restore,
  settle,
  spin,
  spinCount,
  tickGrowth,
  warnRestart,
  type Growth,
} from '../src/growth'

const at = (day: string, time = '00:00') => new Date(day + 'T' + time + ':00').getTime()
const monday = at('2026-12-21')
const minute = 60_000
const veteran = (): Growth => ({ ...freshGrowth(), level: 20 })
const win = (g: Growth, time = monday, full = 8) =>
  settle(g, 'level-' + g.level, 1, g.level, '', time, false, full)

test('settlement: replay after serialized reload cannot pay twice, skips and modes have separate effects', () => {
  const g = freshGrowth()
  assert.equal(g.tubes, 2)
  for (let level = 1; level <= 6; level++) {
    const outcome = settle(g, String(level), level === 5 ? 2 : level === 6 ? 4 : 1, level, '', monday, false)
    assert.equal(outcome.coins, level === 6 ? 110 : 10)
  }
  assert.equal(g.coins, 160)
  assert.equal(g.coinProgress, 0)
  assert.equal(g.checkDays, 0)
  assert.equal(g.streak, 0)
  assert.equal(g.wins, 6)
  assert.equal(g.level, 7)
  assert.equal(settle(g, 'skip', 1, 7, '', monday, true).coins, 0)
  assert.equal(g.level, 8)
  assert.equal(g.wins, 6)
  assert.equal(g.coinProgress, 0)
  const reload: Growth = JSON.parse(JSON.stringify(g))
  assert.equal(settle(reload, '6', 4, 6, '', monday, false).coins, 0)
  assert.equal(settle(reload, 'skip', 1, 7, '', monday, false).coins, 0)
  assert.deepEqual(reload, g)
})

test('streak: next level magnet at three, warn only after four net moves, penalty suppresses neither future play nor skip', () => {
  const g = { ...freshGrowth(), level: 10 }
  assert.equal(canSkip(g), true)
  win(g)
  win(g)
  assert.equal(canSkip(g), false)
  assert.match(win(g).message, /Magnet/)
  assert.equal(g.streak, 3)
  assert.equal(warnRestart(g, 4), false)
  restartPenalty(g, 4)
  assert.equal(g.streak, 3)
  const reload: Growth = JSON.parse(JSON.stringify(g))
  win(g)
  assert.equal(g.streak, 1)
  assert.equal(warnRestart(reload, 5), true)
  restartPenalty(reload, 5)
  assert.equal(reload.streak, 0)
  assert.equal(canSkip(reload), true)
  assert.equal(reload.wins, 3)
  assert.equal(reload.daily?.score, 30)
  assert.equal(reload.weekly?.score, 3)
})

test('daily crowns: leap February, four milestones, invalid dates, repeated date and repeated session', () => {
  const g = veteran()
  const now = at('2028-02-29')
  for (let day = 1; day <= 29; day++) {
    const date = '2028-02-' + String(day).padStart(2, '0')
    const reward = settle(g, date, 3, day, date, now, false)
    assert.equal(reward.coins, 10)
    assert.equal(g.gems, day < 7 ? 0 : day < 21 ? 1 : day < 29 ? 4 : 9)
    assert.equal(g.tubes, day < 14 ? 2 : day < 29 ? 3 : 5)
  }
  assert.equal(g.level, 20)
  assert.equal(g.wins, 0)
  assert.equal(g.checkDays, 1)
  assert.deepEqual(monthProgress(g, '2028-02'), { count: 29, goals: [7, 14, 21, 29] })
  assert.deepEqual(monthProgress(g, '2027-02'), { count: 0, goals: [7, 14, 21, 28] })
  const reload = structuredClone(g)
  for (const date of ['2028-02-01', '2027-02-29', '2028-03-01', 'not a day']) {
    settle(reload, 'duplicate', 3, 1, date, now, false)
  }
  settle(reload, '2028-02-01', 3, 1, '2028-01-01', now, false)
  assert.deepEqual(reload, g)
})

test('daily checks: one check per local day including a DST transition, reward once, reset after day 7', () => {
  const g = veteran()
  for (let day = 5; day <= 12; day++) {
    const now = new Date(2026, 2, day, 23, 55).getTime()
    assert.equal(localDay(now), '2026-03-' + String(day).padStart(2, '0'))
    const reward = win(g, now)
    assert.equal(reward.message.includes('7 days'), day === 11)
    assert.equal(win(g, now + minute).message.includes('7 days'), false)
    assert.equal(g.checkDays, day === 12 ? 1 : day - 4)
  }
})

test('restore: one or two missed days, grant before or after today’s first win, forfeit and expiry', () => {
  for (const gap of [2, 3]) {
    for (const before of [false, true]) {
      const g = veteran()
      qaReset(g, monday)
      const now = monday + (gap - 2) * 1440 * minute
      assert.equal(canRestore(g, now), true)
      const tubes = g.tubes
      if (before) assert.equal(restore(g, now), true)
      win(g, now)
      if (!before) assert.equal(restore(g, now), true)
      assert.equal(restore(g, now), false)
      assert.equal(g.tubes, tubes + 2)
      assert.equal(g.checkDays, 7)
      assert.equal(g.lastCheck, localDay(now))
    }
  }
  const g = veteran()
  qaReset(g, monday)
  resetCheck(g, monday)
  assert.equal(canRestore(g, monday), false)
  win(g)
  assert.equal(g.checkDays, 1)
  qaReset(g, monday)
  const expired = at('2026-12-23')
  assert.equal(restore(g, expired), false)
  tickGrowth(g, expired)
  assert.equal(g.checkDays, 0)
  win(g, expired)
  assert.equal(g.checkDays, 1)
})

test('wheel: eight weighted segments, rare conversion, one free and three verified ads, day rollover', () => {
  assert.deepEqual(
    WHEEL.map((item) => item.weight),
    [23, 8, 1, 17.5, 15, 17.5, 9, 9],
  )
  assert.equal(
    WHEEL.reduce((n, item) => n + item.weight, 0),
    100,
  )
  assert.equal(spin(freshGrowth(), monday, false), null)
  let accumulated = 0
  WHEEL.forEach(({ weight }, index) => {
    assert.equal(spin(veteran(), monday, false, () => (accumulated + weight / 2) / 100)?.index, index)
    accumulated += weight
  })
  const g = veteran()
  const rare = () => 0.315
  assert.equal(spin(g, monday, true), null)
  spin(g, monday, false, rare)
  assert.equal(spin(g, monday, false), null)
  spin(g, monday, true, rare)
  assert.deepEqual(g.owned.slice(-2), ['BALL_18', 'BALL_19'])
  spin(g, monday, true, rare)
  assert.equal(g.coins, 1000)
  spin(g, monday, true, () => 0.4)
  assert.equal(g.bonusUndo, 2)
  assert.equal(spin(g, monday, true), null)
  assert.equal(spinCount(g, monday), 4)
  const tomorrow = at('2026-12-22')
  assert.equal(spinCount(g, tomorrow), 0)
  spin(g, tomorrow, false, () => 0.9)
  assert.equal(g.tubes, 3)
  assert.equal(spin(g, monday, false), null)
})

test('daily race: 49 rivals, 30 minute slots, four-slot idle limit and deterministic catch-up across reload', () => {
  assert.deepEqual(
    ABILITIES.map((a) => [a.chance, a.min, a.max]),
    [
      [0.1, 4, 6],
      [0.3, 6, 8],
      [0.5, 8, 10],
      [0.7, 10, 14],
      [0.85, 14, 18],
    ],
  )
  assert.deepEqual(
    TIERS.map((t) => t.counts),
    [
      [29, 15, 4, 1, 0],
      [27, 14, 5, 2, 1],
      [23, 16, 6, 3, 1],
      [20, 16, 8, 3, 2],
      [17, 16, 10, 4, 2],
      [13, 16, 11, 6, 3],
    ],
  )
  for (const [tier, model] of TIERS.entries()) {
    const g = veteran()
    tickGrowth(g, monday)
    g.daily!.tier = tier
    const start = leaderboard(g, false, monday + 29 * minute)
    assert.equal(start.rank, 50)
    assert.equal(start.rows.length, 50)
    assert.equal(new Set(start.rows.map((r) => r.name)).size, 50)
    assert.equal(start.tier, model.label)
    assert.equal(start.ends, at('2026-12-22'))
    assert.equal(
      model.counts.reduce((n, v) => n + v),
      49,
    )
    const offline = structuredClone(g)
    for (let i = 1; i <= 4; i++) tickGrowth(g, monday + 30 * i * minute)
    const after = [...g.daily!.bots]
    assert.ok(after.some(Boolean))
    tickGrowth(g, monday + 12 * 60 * minute)
    tickGrowth(offline, monday + 12 * 60 * minute)
    assert.deepEqual(g.daily!.bots, after)
    assert.deepEqual(offline, g)
    win(g, monday + 12 * 60 * minute, 7)
    const board = leaderboard(g, false, monday + 13 * 60 * minute)
    assert.equal(board.rank, board.rows.findIndex((row) => row.me) + 1)
    assert.equal(board.rows[board.rank - 1].score, 8)
    assert.notDeepEqual(g.daily!.bots, after)
  }
})

test('weekly race: 56 slots per Monday, tier ranges and factor bounds, promotion, demotion, no duplicate payouts', () => {
  for (const [tier, model] of TIERS.entries()) {
    const g = veteran()
    tickGrowth(g, monday)
    g.weekly!.tier = tier
    g.daily!.tier = tier
    assert.equal(leaderboard(g, true, monday).ends, at('2026-12-28'))
    assert.equal(leaderboard(g, true, monday + 179 * minute).rows.length, 50)
    assert.equal(g.weekly!.slot, 0)
    tickGrowth(g, monday + 180 * minute)
    assert.equal(g.weekly!.slot, 1)
    const sunday = at('2026-12-27', '23:59')
    tickGrowth(g, sunday)
    assert.equal(g.weekly!.slot, 55)
    for (const score of g.weekly!.bots) {
      assert.ok(score >= Math.round(((85 * model.week - model.spread) * 0.7 * 55) / 56))
      assert.ok(score <= Math.round(((85 * model.week + model.spread) * 1.3 * 55) / 56))
    }
    const low = structuredClone(g)
    low.weekly!.score = 1
    g.weekly!.score = 500
    g.daily!.score = 500
    const next = at('2026-12-28')
    tickGrowth(g, next)
    tickGrowth(low, next)
    assert.equal(g.weekly!.tier, Math.min(tier + 1, 5))
    assert.equal(g.daily!.tier, Math.min(tier + 1, 5))
    assert.equal(low.weekly!.tier, Math.max(tier - 1, 0))
    assert.equal(low.coins, 0)
    assert.equal(g.coins, 200 + 50 * tier)
    assert.equal(g.tubes, 2 + (tier + 3) * 2)
    const snapshot = structuredClone(g)
    tickGrowth(g, sunday)
    tickGrowth(g, next)
    assert.deepEqual(g, snapshot)
  }
})

test('season close: exact payout and promotion boundaries for daily and weekly ranks in all tiers', () => {
  for (let tier = 0; tier < 6; tier++) {
    for (const rank of [1, 3, 4, 10, 11, 40, 41, 50]) {
      for (const weekly of [false, true]) {
        const g = veteran()
        tickGrowth(g, monday)
        const race = weekly ? g.weekly! : g.daily!
        race.score = 5
        race.tier = tier
        race.slot = weekly ? 56 : 48
        race.bots.fill(10, 0, rank - 1)
        assert.equal(leaderboard(g, weekly, monday).rank, rank)
        const next = leaderboard(g, weekly, at('2026-12-28'))
        assert.equal(
          next.tier,
          TIERS[Math.min(5, Math.max(0, tier + (rank <= 10 ? 1 : rank > 40 ? -1 : 0)))].label,
        )
        const reward = g.tubes - 2
        if (rank <= (weekly ? 3 : 10)) assert.ok(reward >= 1 && reward <= 8)
        else assert.equal(reward, 0)
        const coins = !weekly || rank > 40 ? 0 : (rank <= 3 ? 200 : rank <= 10 ? 150 : 100) + 50 * tier
        assert.equal(g.coins, coins)
      }
    }
  }
})

test('daily chase: single-step increments follow ability bands and the leader normally keeps a narrow lead', () => {
  let below = 0,
    races = 0
  for (let day = 1; day <= 365; day++) {
    const now = new Date(2026, 0, day).getTime()
    const g = veteran()
    tickGrowth(g, now)
    const r = g.daily!
    r.tier = day % TIERS.length
    const tier = TIERS[r.tier]
    tickGrowth(g, now + 30 * minute)
    const abilities = tier.counts.flatMap((count, index) => Array(count).fill(ABILITIES[index]))
    r.bots.forEach((score, i) => {
      if (score > 0) assert.ok(score >= abilities[i].min && score <= abilities[i].max)
    })
    r.score = tier.top
    r.bots.fill(tier.top - 2, 49 - tier.chase)
    tickGrowth(g, now + 60 * minute)
    for (const points of r.bots.slice(-tier.chase)) {
      if (points === tier.top - 2) continue
      assert.ok(points === tier.top - 1 || points === tier.top + 1)
      if (points < tier.top) below++
      races++
    }
  }
  assert.ok(races > 400)
  assert.ok(below / races > 0.85 && below / races < 0.95)
})
