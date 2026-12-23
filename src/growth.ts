import { GameMode } from './contracts'

/** Persistent offline progression. Wall-clock dates are local calendar dates. */
export interface Growth {
  level: number
  coins: number
  streak: number
  wins: number
  tubes: number
  shuffles: number
  bonusUndo: number
  claimedSessionIds: string[]
  owned: string[]
  crowns: string[]
  gems: number
  coinProgress: number
  checkDays: number
  lastCheck: string
  previousCheck?: { day: string; days: number }
  spinDay: string
  spins: number
  daily?: Race
  weekly?: Race
}

export function freshGrowth(): Growth {
  return {
    level: 1,
    coins: 0,
    streak: 0,
    wins: 0,
    tubes: 2,
    shuffles: 2,
    bonusUndo: 0,
    claimedSessionIds: [],
    crowns: [],
    gems: 0,
    coinProgress: 0,
    owned: [
      'THEME_DEFAULT_V3',
      'THEME_1',
      'TUBE_DEFAULT_V3',
      'TUBE_1',
      'BALL_1',
      'BALL_1_1',
      'BALL_15',
      'EFFECT_stopper',
    ],
    checkDays: 0,
    lastCheck: '',
    spinDay: '',
    spins: 0,
  }
}

const pad = (n: number) => String(n).padStart(2, '0')
export function localDay(now: number) {
  const d = new Date(now)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

// UTC midnight of the calendar label only, so DST cannot add or lose a day.
function daysApart(earlier: string, later: string) {
  return (Date.parse(later) - Date.parse(earlier)) / 86400000
}
function shiftDay(day: string, count: number) {
  return new Date(Date.parse(day) + count * 86400000).toISOString().slice(0, 10)
}
function validDay(day: string) {
  return /^\d{4}-\d\d-\d\d$/.test(day) && Number.isFinite(Date.parse(day)) && day === shiftDay(day, 0)
}

export function monthProgress(g: Growth, month: string) {
  const [y, m] = month.split('-').map(Number)
  const count = g.crowns.filter((day) => day.startsWith(month + '-')).length
  return { count, goals: [7, 14, 21, new Date(y, m, 0).getDate()] }
}

function awardCrown(g: Growth, day: string) {
  g.crowns.push(day)
  const { goals, count } = monthProgress(g, day.slice(0, 7))
  const milestone = goals.indexOf(count)
  if (milestone === -1) return '+1 crown'
  g.gems += [1, 0, 3, 5][milestone]
  g.tubes += [0, 1, 0, 2][milestone]
  return [
    '7 crowns · +1 gem',
    '14 crowns · +1 tube',
    '21 crowns · +3 gems',
    'Monthly cup · +5 gems · +2 tubes',
  ][milestone]
}

function recoverable(day: string, days: number, today: string) {
  const span = daysApart(day, today)
  return span >= 2 && span <= 3 && days >= 1 && days < 7
}

export function canRestore(g: Growth, now: number) {
  const today = localDay(now)
  const p = g.previousCheck
  return (
    g.level >= 10 &&
    today >= g.lastCheck &&
    (recoverable(g.lastCheck, g.checkDays, today) || !!(p && recoverable(p.day, p.days, today)))
  )
}

// Keep a missed streak redeemable even if today's first win precedes the ad.
export function restore(g: Growth, now: number) {
  if (!canRestore(g, now)) return false
  const today = localDay(now)
  if (recoverable(g.lastCheck, g.checkDays, today)) {
    g.lastCheck = shiftDay(today, -1)
  } else if (g.previousCheck) {
    const total = g.checkDays + g.previousCheck.days
    if (total >= 7) g.tubes += 2
    g.checkDays = total > 7 ? total - 7 : total
  }
  delete g.previousCheck
  return true
}

export function resetCheck(g: Growth, now: number) {
  const today = localDay(now)
  if (daysApart(g.lastCheck, today) > 1) {
    g.lastCheck = ''
    g.checkDays = 0
  }
  delete g.previousCheck
}

function checkIn(g: Growth, now: number) {
  const today = localDay(now)
  if (g.lastCheck >= today) return ''
  const continuous = daysApart(g.lastCheck, today) === 1
  if (!continuous) {
    g.previousCheck = recoverable(g.lastCheck, g.checkDays, today)
      ? { day: g.lastCheck, days: g.checkDays }
      : undefined
  }
  g.checkDays = continuous ? (g.checkDays % 7) + 1 : 1
  g.lastCheck = today
  if (g.checkDays !== 7) return ''
  g.tubes += 2
  return '7 days · +2 tubes'
}

export const WHEEL = [
  { label: '30 coins', weight: 23, coins: 30 },
  { label: 'Tube ×2', weight: 8, tubes: 2 },
  { label: 'Rare skin', weight: 1, skin: true },
  { label: 'Undo ×2', weight: 17.5, undo: 2 },
  { label: '50 coins', weight: 15, coins: 50 },
  { label: 'Undo ×1', weight: 17.5, undo: 1 },
  { label: 'Tube ×1', weight: 9, tubes: 1 },
  { label: '100 coins', weight: 9, coins: 100 },
]

export function spinCount(g: Growth, now: number) {
  const today = localDay(now)
  return today > g.spinDay ? 0 : today === g.spinDay ? g.spins : 4
}

export function spin(g: Growth, now: number, rewarded: boolean, random = Math.random) {
  const count = spinCount(g, now)
  if (g.level < 9 || count >= 4 || rewarded !== count > 0) return null
  let roll = random() * 100
  if (roll < 0 || roll >= 100) return null
  const index = WHEEL.findIndex((item) => (roll -= item.weight) < 0)
  if (index < 0) return null
  const item = WHEEL[index]
  let message = item.label
  if (item.skin) {
    const id = ['BALL_18', 'BALL_19'].find((skin) => !g.owned.includes(skin))
    if (id) g.owned.push(id)
    else {
      g.coins += 1000
      message = 'Duplicate · +1000 coins'
    }
  }
  g.coins += item.coins ?? 0
  g.tubes += item.tubes ?? 0
  g.bonusUndo += item.undo ?? 0
  g.spinDay = localDay(now)
  g.spins = count + 1
  return { index, message }
}

export const canSkip = (g: Growth) => g.streak === 0
export const warnRestart = (g: Growth, steps: number) => g.streak > 0 && steps > 4
export function restartPenalty(g: Growth, steps: number) {
  if (warnRestart(g, steps)) g.streak = 0
}

export const TIERS = [
  {
    id: 'Bronze_1',
    label: 'Bronze',
    counts: [29, 15, 4, 1, 0],
    L: 15,
    top: 23,
    chase: 1,
    week: 0.5,
    spread: 6,
  },
  {
    id: 'Silver_1',
    label: 'Silver',
    counts: [27, 14, 5, 2, 1],
    L: 25,
    top: 35,
    chase: 1,
    week: 0.6,
    spread: 6,
  },
  { id: 'Gold_1', label: 'Gold', counts: [23, 16, 6, 3, 1], L: 35, top: 42, chase: 1, week: 0.8, spread: 6 },
  {
    id: 'Platinum_1',
    label: 'Platinum',
    counts: [20, 16, 8, 3, 2],
    L: 40,
    top: 52,
    chase: 2,
    week: 1,
    spread: 12,
  },
  {
    id: 'Diamond_1',
    label: 'Diamond',
    counts: [17, 16, 10, 4, 2],
    L: 46,
    top: 60,
    chase: 2,
    week: 1.2,
    spread: 12,
  },
  {
    id: 'Master_1',
    label: 'Master',
    counts: [13, 16, 11, 6, 3],
    L: 66,
    top: 78,
    chase: 3,
    week: 1.4,
    spread: 12,
  },
]
export const ABILITIES = [
  { chance: 0.1, min: 4, max: 6 },
  { chance: 0.3, min: 6, max: 8 },
  { chance: 0.5, min: 8, max: 10 },
  { chance: 0.7, min: 10, max: 14 },
  { chance: 0.85, min: 14, max: 18 },
]
const IDLE_LEAD_LIMIT = 4,
  TOP_BELOW_PROBABILITY = 0.9

interface Race {
  period: string
  tier: number
  score: number
  bots: number[]
  slot: number
  lastActive: number
  notice: string
}

function newRace(period: string, tier = 0, notice = ''): Race {
  return { period, tier, score: 0, bots: Array<number>(49).fill(0), slot: 0, lastActive: 0, notice }
}

// Per-slice stream. Reopening a leaderboard or replaying elapsed slices
// after a reload produces exactly the same standings as staying online.
function stream(r: Race, slot: number) {
  let seed = (Date.parse(r.period) / 86400000) * 4096 + r.tier * 64 + slot
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x)
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}
function dailyStep(r: Race, slot: number) {
  const tier = TIERS[r.tier]
  const random = stream(r, slot)
  let i = 0
  const sprint = r.score >= tier.L && rankOf(r) <= 3
  for (const [ability, size] of tier.counts.entries()) {
    const { chance, min, max } = ABILITIES[ability]
    for (let n = 0; n < size; n++, i++) {
      if (random() >= chance) continue
      const delta = min + Math.floor(random() * (max - min + 1))
      const chasing = i >= r.bots.length - tier.chase
      const ceiling = chasing
        ? sprint && random() < TOP_BELOW_PROBABILITY
          ? r.score - 1
          : Math.max(tier.top, r.score + 1)
        : tier.L
      r.bots[i] = Math.max(r.bots[i], Math.min(ceiling, r.bots[i] + delta))
    }
  }
}
function advance(r: Race, weekly: boolean, to: number) {
  if (to <= r.slot) return
  if (weekly) {
    const { week, spread } = TIERS[r.tier]
    const random = stream(r, 56)
    r.bots = r.bots.map(() => {
      const goal = 85 * week + (2 * random() - 1) * spread
      return Math.round((goal * (0.7 + 0.6 * random()) * to) / 56)
    })
  } else {
    for (let s = r.slot + 1; s <= Math.min(to, r.lastActive + IDLE_LEAD_LIMIT); s++) dailyStep(r, s)
  }
  r.slot = to
}

function rankOf(r: Race) {
  return 1 + r.bots.filter((points) => points > r.score || !r.score).length
}

function rollover(r: Race, weekly: boolean, period: string, g: Growth) {
  if (!r.score) return newRace(period, r.tier, r.notice)
  advance(r, weekly, weekly ? 56 : 48)
  const rank = rankOf(r)
  const tubes = rank <= (weekly ? 3 : 10) ? Math.max(1, r.tier + 4 - rank) : 0
  const coins = !weekly
    ? 0
    : rank <= 3
      ? 200 + r.tier * 50
      : rank <= 10
        ? 150 + r.tier * 50
        : rank <= 40
          ? 100 + r.tier * 50
          : 0
  g.tubes += tubes
  g.coins += coins
  const tier = Math.max(0, Math.min(TIERS.length - 1, r.tier + (rank <= 10 ? 1 : rank > 40 ? -1 : 0)))
  const notice = [
    `Last rank #${rank}`,
    coins && `+${coins} coins`,
    tubes && `+${tubes} tube${tubes === 1 ? '' : 's'}`,
    tier !== r.tier && (tier > r.tier ? 'Promoted' : 'Demoted'),
  ]
    .filter(Boolean)
    .join(' · ')
  return newRace(period, tier, notice)
}

function refresh(g: Growth, weekly: boolean, now: number) {
  const d = new Date(now)
  const dayIndex = weekly ? (d.getDay() + 6) % 7 : 0
  const period = shiftDay(localDay(now), -dayIndex)
  const slot = weekly
    ? dayIndex * 8 + Math.floor(d.getHours() / 3)
    : d.getHours() * 2 + Math.floor(d.getMinutes() / 30)
  const field = weekly ? 'weekly' : 'daily'
  const stored = g[field]
  const prev = stored && validDay(stored.period) ? stored : newRace(period)
  const r = period > prev.period ? rollover(prev, weekly, period, g) : prev
  g[field] = r
  if (period === r.period) advance(r, weekly, slot)
  return r
}

export function tickGrowth(g: Growth, now: number) {
  if (g.level < 10) return
  refresh(g, false, now)
  refresh(g, true, now)
  const today = localDay(now)
  if (daysApart(g.lastCheck, today) > 3) resetCheck(g, now)
  if (g.previousCheck && daysApart(g.previousCheck.day, today) > 3) delete g.previousCheck
}

export function leaderboard(g: Growth, weekly: boolean, now: number) {
  const r = refresh(g, weekly, now)
  const names = ['Moon', 'South', 'Mint', 'Mist', 'Dawn', 'Pearl', 'Star']
  const objects = ['Sail', 'Cat', 'Deer', 'Jay', 'Fin', 'Bun', 'Fish']
  const rows = r.bots.map((score, i) => ({
    name: names[i % 7] + objects[Math.floor(i / 7)],
    score,
    me: false,
  }))
  rows.push({ name: 'You', score: r.score, me: true })
  rows.sort((a, b) => b.score - a.score || (a.score ? Number(b.me) - Number(a.me) : 0))
  const ends = new Date(shiftDay(r.period, weekly ? 7 : 1) + 'T00:00:00').getTime()
  return { tier: TIERS[r.tier].label, rank: rankOf(r), rows, ends, notice: r.notice }
}

export function qaReset(g: Growth, now: number) {
  g.lastCheck = shiftDay(localDay(now), -2)
  g.checkDays = 6
  delete g.previousCheck
  delete g.daily
  delete g.weekly
  tickGrowth(g, now)
}

/** Grants, leaderboard scoring and the session receipt share a single save. */
export function settle(
  g: Growth,
  sessionId: string,
  mode: number,
  level: number,
  day: string,
  now: number,
  skipped: boolean,
  fullTubes = 1,
) {
  const daily = mode === GameMode.DailyChallenge
  const today = localDay(now)
  if (
    !sessionId ||
    g.claimedSessionIds.includes(sessionId) ||
    (daily && (!validDay(day) || day > today || g.crowns.includes(day)))
  ) {
    return { coins: 0, message: 'Unavailable' }
  }
  tickGrowth(g, now)
  g.claimedSessionIds.push(sessionId)
  if (!daily) g.level = Math.max(g.level, level + 1)
  if (skipped) return { coins: 0, message: 'Skipped' }

  const messages: string[] = []
  let coins = 10
  if (daily) {
    messages.push(awardCrown(g, day))
  } else {
    g.wins++
    if (level >= 3) g.coinProgress++
    if (level >= 3 && g.coinProgress >= 4) {
      coins += 100
      g.coinProgress = 0
      messages.push('Coin chest +100')
    }
    if (level >= 10) {
      g.streak = (g.streak % 3) + 1
      if (g.streak === 3) messages.push('Magnet next level')
    }
  }
  if (daily || level >= 10) {
    messages.push(checkIn(g, now))
    const dlb = refresh(g, false, now)
    dlb.score += Math.max(1, Math.trunc(fullTubes)) + g.streak
    dlb.lastActive = dlb.slot
    refresh(g, true, now).score++
  }
  g.coins += coins
  return { coins, message: messages.filter(Boolean).join(' · ') }
}
