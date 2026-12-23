/** Offline Chrome acceptance. Run "npm run build" then "npx tsx tests/activities.ts".
 * Save fixtures skip the campaign grind. All subsequent actions go through visible controls.
 * No mutations of the running game, fake input callbacks, network service or fake clocks.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, type BrowserContext, type Page } from 'playwright'
import { localDay } from '../src/growth'
import { migrate, type Save } from '../src/systems'
import { begin, apply, mainRequest } from '../src/run'
import { solve } from '../src/core/solver'
import { move } from '../src/core/board'
import { eligible } from '../src/core/shuffle'

type Inspect = {
  s: Save
  busy: boolean
  now: number
  sound: { paused: boolean; state: string }
  render: { tubes: { x: number; y: number }[] }
}
const build = resolve('dist/index.html')
const out = 'output/playwright/activities'
mkdirSync(out, { recursive: true })
const url = pathToFileURL(build).href
const hash = createHash('sha256').update(readFileSync(build)).digest('hex')
const viewport = { width: 375, height: 812 }
const browser = await chromium.launch({ channel: 'chrome', headless: true })
let context: BrowserContext | undefined
let page: Page
const issues: string[] = []
const checks: { name: string; observed: unknown }[] = []
const device = { browser: browser.version(), viewport, transport: 'file:', offline: true, buildSha256: hash }
function record(name: string, observed: unknown = true) {
  checks.push({ name, observed })
  console.log(name, observed)
}
const wait = (ms: number) => page.waitForTimeout(ms)
const action = (key: string) => page.locator('[data-act="' + key + '"]:visible').last()
async function read(): Promise<Inspect> {
  return page.evaluate(() => (window as unknown as { inspectGame: () => Inspect }).inspectGame())
}
async function saved(): Promise<Save> {
  return page.evaluate(() => JSON.parse(localStorage.getItem('moon-marbles')!))
}
async function capture(name: string) {
  await page.screenshot({ path: out + '/' + name + '.png', timeout: 5000 })
}
async function seed(s: Save) {
  await context?.close()
  context = await browser.newContext({ viewport, offline: true })
  await context.addInitScript((fixture) => {
    if (location.protocol === 'file:' && !sessionStorage.getItem('fixture')) {
      localStorage.setItem('moon-marbles', JSON.stringify(fixture))
      sessionStorage.setItem('fixture', '1')
    }
  }, s)
  page = await context.newPage()
  page.setDefaultTimeout(5000)
  page.on('pageerror', (error) => issues.push(error.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') issues.push(msg.text().slice(0, 160))
  })
  page.on('request', (req) => {
    if (/^https?:/.test(req.url())) issues.push(req.url().slice(0, 100))
  })
  await page.goto(url)
  await page.waitForFunction(
    () => typeof (window as unknown as { inspectGame?: unknown }).inspectGame === 'function',
  )
  assert.equal(await page.evaluate(() => navigator.onLine), false)
  await wait(550)
}
async function press(key: string) {
  await action(key).click()
  // Covers 150 ms UI throttle and the 233 ms opening transition.
  await wait(260)
}
async function tube(i: number) {
  const box = (await read()).render.tubes[i]
  assert(box, 'Tube ' + i + ' missing')
  await page.mouse.click(box.x, box.y)
}
async function adClosed() {
  await page.locator('#ad').waitFor({ state: 'hidden', timeout: 10000 })
  await wait(270)
}
async function adShown() {
  await page.locator('#ad').waitFor({ state: 'visible', timeout: 1000 })
  assert((await read()).sound.paused, 'Advertisement did not pause audio')
}
function fixture(level: number, count: number | null = 0) {
  const s = migrate({ level })
  const r = begin(mainRequest(level, false))
  s.run = r
  s.page = 'play'
  const { status, path } = solve(r.board)
  assert.equal(status, 'Solvable')
  assert(path.length > (count ?? 0))
  for (const { from, to } of path.slice(0, count ?? -1)) apply(r, move(r.board, from, to))
  return { s, r, last: path.at(-1)! }
}
function dateAgo(n: number) {
  const date = new Date()
  date.setDate(date.getDate() - n)
  return localDay(date.getTime())
}

async function social() {
  const s = migrate({ level: 18, coins: 1200, streak: 3 })
  s.g.checkDays = 6
  s.g.lastCheck = dateAgo(2)
  await seed(s)
  await press('checkin')
  await capture('restore')
  await press('restore')
  await adShown()
  await adClosed()
  const g = (await saved()).g
  assert.equal(g.lastCheck, dateAgo(1))
  assert.equal(g.checkDays, 6)
  assert.equal(g.tubes, s.g.tubes)
  assert.equal(await action('restore').count(), 0)
  record('One missed day restored; no early tube award', { lastCheck: g.lastCheck, days: g.checkDays })
  await press('close')
  await press('streak')
  assert.equal(await page.locator('.l-track .done').count(), 3)
  await press('open')
  await wait(1900)
  await capture('magnet')
  assert.equal((await saved()).g.streak, 3)
  await press('done')
  await press('play')
  await wait(550)
  assert.equal((await read()).s.run?.board.tubes.flatMap((t) => t.balls).filter((b) => b.magnet).length, 1)
  assert.equal(await action('skip').count(), 0)
  record('Three wins, chest and exactly one magnetic ball; skip suppressed')
  await press('settings')
  await press('home')
  for (const key of ['dayRank', 'weekRank']) {
    await press(key)
    assert.equal(await page.locator('.l-row').count(), 50)
    assert.equal(await page.locator('.l-row.me').count(), 1)
    const remaining = await page.locator('.l-timer').innerText()
    assert.match(remaining, /^\d+:\d{2}:\d{2}$/)
    assert.match(await action('me').innerText(), key === 'dayRank' ? /points/ : /wins/)
    await press('me')
    await wait(450)
    await capture(key)
    await press(key === 'dayRank' ? 'week' : 'day')
    assert.equal(await page.locator('.l-row').count(), 50)
    assert.match(await action('me').innerText(), key === 'dayRank' ? /wins/ : /points/)
    await press('close')
    record(key + ' with 49 bots, own row and alternating tabs', { remaining })
  }
  await press('shop')
  for (const [key, count, pick, id] of [
    ['tube', 16, 15, 'TUBE_15'],
    ['ball', 20, 13, 'BALL_13'],
    ['theme', 37, 2, 'THEME_2'],
    ['effect', 3, 2, 'EFFECT_candle'],
  ] as const) {
    await press(key)
    assert.equal(await page.locator('.l-card').count(), count)
    const before = await saved()
    await press('pick' + pick)
    if (key === 'tube') {
      await adShown()
      await adClosed()
      assert((await saved()).ads.lastReward > before.ads.lastReward)
    } else if (key === 'ball') {
      await press('buy')
    }
    const after = await saved()
    assert.equal(after.skins[key], id)
    assert(after.g.owned.includes(id))
    assert.equal(before.g.coins - after.g.coins, key === 'ball' ? 600 : 0)
    record('Boutique ' + key, { count, id, spent: before.g.coins - after.g.coins })
  }
  await press('close')
  const skins = (await saved()).skins
  await page.reload()
  await wait(560)
  assert.deepEqual((await read()).s.skins, skins)
  await capture('mint')
  record('Four equipped skins persisted through offline reload', skins)
  await press('wheel')
  const weights = await page
    .locator('.l-dial>[title]')
    .evaluateAll((items) => items.map((item) => parseFloat(item.getAttribute('title')!.split('·')[1])))
  assert.deepEqual(weights, [23, 8, 1, 17.5, 15, 17.5, 9, 9])
  const rewards: string[] = []
  for (let n = 0; n < 4; n++) {
    const before = await saved()
    await press('spin')
    if (n > 0) {
      await adShown()
      await adClosed()
    }
    await wait(2270)
    const after = await saved()
    assert.equal(after.g.spins, n + 1)
    assert.equal(after.ads.lastReward > before.ads.lastReward, n > 0)
    assert(
      after.g.coins > before.g.coins ||
        after.g.tubes > before.g.tubes ||
        after.g.bonusUndo > before.g.bonusUndo ||
        after.g.owned.length > before.g.owned.length,
    )
    rewards.push(await page.locator('.l-caption').innerText())
  }
  assert(await action('spin').isDisabled())
  await capture('wheel-cap')
  await press('close')
  await press('wheel')
  assert(await action('spin').isDisabled())
  await press('close')
  record('One free spin plus three rewarded spins, daily cap after reopen', { weights, rewards })
  await press('daily')
  assert.equal(
    await page.locator('.l-days button').count(),
    new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate(),
  )
  assert(await action('next').isDisabled())
  await press('goals')
  assert.equal(await page.locator('.l-panel .l-info').count(), 4)
  await press('back')
  await press('prev')
  assert(await action('next').isEnabled())
  const expected = await page.locator('.l-days button.active').getAttribute('data-act')
  assert(expected && expected < dateAgo(0))
  await capture('previous-month')
  await press('start')
  await adShown()
  await adClosed()
  const state = (await read()).s
  assert.equal(state.run?.request.mode, 3)
  assert.equal(state.run?.request.day, expected)
  assert.equal(state.run?.board.tubes.length, 7)
  assert.equal(state.g.level, 18)
  record('Calendar previous month, rewarded replay on first day', { day: expected, level: state.g.level })
}

async function adBoundary() {
  await seed(migrate({ level: 6 }))
  await press('play')
  await adShown()
  await adClosed()
  assert.equal((await saved()).run?.request.level, 6)
  assert((await saved()).ads.lastAd > 0)
  record('New game from home shows an interstitial after five wins')
  // Keep one genuine receipt for the immediate next interstitial check.
  let lastAd = 0
  for (const level of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const { s, last } = fixture(level, null)
    if (level === 7) s.ads.lastAd = lastAd
    if (level === 8) s.ads.lastAd = Date.now() - 61000
    await seed(s)
    assert.equal(await page.locator('#banner').isVisible(), level > 1)
    await tube(level === 1 ? 1 : last.from)
    await wait(130)
    await tube(level === 1 ? 0 : last.to)
    await action('next').waitFor()
    await wait(450)
    assert.equal(await page.locator('#banner').isVisible(), false)
    const result = await saved()
    assert.equal(result.g.level, level + 1)
    assert.equal(result.g.wins, level)
    assert.equal(result.g.claimedSessionIds.length, 1)
    await press('next')
    const shown = level === 6 || level === 8
    assert.equal(await page.locator('#ad').isVisible(), shown)
    if (shown) {
      await adShown()
      if (level === 6) await capture('first-interstitial')
      await adClosed()
    }
    const after = await saved()
    assert.equal(after.run?.request.level, level + 1)
    assert.equal(after.g.coins, result.g.coins)
    assert.equal(after.ads.lastAd > s.ads.lastAd, shown)
    assert(await page.locator('#banner').isVisible())
    if (shown) lastAd = after.ads.lastAd
    record('Next after level ' + level, {
      interstitial: shown,
      bannerAfterNext: true,
      priorAd: level === 7 ? 'level 6 receipt' : level === 8 ? 'fixture 61s ago' : 'none',
    })
  }
  const { s, last } = fixture(6, null)
  s.g.tubes = 0
  await seed(s)
  await press('add')
  await adShown()
  await adClosed()
  const withTube = await saved()
  assert.equal(withTube.run?.added, 1)
  assert(withTube.ads.lastReward > 0)
  // Re-open the saved board with a 30-second-old reward receipt. Leave wall time intact.
  withTube.ads.lastReward = Date.now() - 30000
  await seed(withTube)
  await tube(last.from)
  await wait(120)
  await tube(last.to)
  await action('next').waitFor()
  await wait(450)
  await press('next')
  assert(!(await page.locator('#ad').isVisible()))
  assert.equal((await saved()).ads.lastAd, 0)
  assert.equal((await saved()).run?.request.level, 7)
  record('Level 6 tube reward blocked Next interstitial', { receiptAgeFixtureSeconds: 30 })
}

async function adRollback() {
  for (const mode of ['fail', 'cancel', 'timeout', 'manual', 'ok'] as const) {
    const { s, r } = fixture(6)
    s.ads.mock = mode === 'manual' ? 'ok' : mode
    s.g.tubes = 0
    await seed(s)
    const started = performance.now()
    await press('add')
    if (mode === 'manual' || mode === 'ok' || mode === 'timeout') {
      await adShown()
      const frozen = (await read()).s.run!.elapsed
      const button = await action('add').boundingBox()
      if (button) await page.mouse.click(button.x + button.width / 2, button.y + button.height / 2)
      await wait(210)
      assert.equal((await read()).s.run!.elapsed, frozen)
      assert.equal((await read()).s.run?.added, 0)
      if (mode === 'manual') {
        await capture('cancel')
        await press('cancelAd')
      }
    }
    await adClosed()
    const elapsedMs = Math.round(performance.now() - started)
    if (mode === 'timeout') assert(elapsedMs >= 7900)
    if (mode === 'manual') await wait(1600)
    const state = await read()
    const rewarded = mode === 'ok'
    assert(!state.sound.paused)
    assert.equal(state.s.ads.lastReward > 0, rewarded)
    assert.equal(state.s.g.tubes, 0)
    assert.equal(state.s.run!.added, Number(rewarded))
    assert.equal(state.s.run!.board.tubes.length, r.board.tubes.length + Number(rewarded))
    if (!rewarded) assert.deepEqual(state.s.run!.board, r.board)
    assert.equal((await saved()).ads.lastReward, state.s.ads.lastReward)
    record('Rewarded add ' + mode, { elapsedMs, grants: state.s.run!.added, rewardCooldown: rewarded })
    if (rewarded) {
      await wait(400)
      await press('restart')
      assert(!(await page.locator('#ad').isVisible()))
      assert.equal((await saved()).run?.added, 0)
      assert.equal((await saved()).ads.lastAd, 0)
      record('Replay removed temporary tube and respected reward cooldown')
    }
  }
}

async function replay() {
  const { s, r } = fixture(18, 5)
  s.g.streak = 2
  await seed(s)
  assert.equal(await action('skip').count(), 0)
  await press('restart')
  await action('confirmRestart').waitFor()
  await capture('restart-warning')
  await press('close')
  assert.equal((await read()).s.g.streak, 2)
  assert.equal((await read()).s.run?.turns.length, 5)
  await press('restart')
  await press('confirmRestart')
  await adShown()
  await adClosed()
  const reset = await saved()
  assert.equal(reset.g.streak, 0)
  assert.equal(reset.run?.turns.length, 0)
  assert.deepEqual(reset.run?.board, r.initial)
  assert(reset.ads.lastAd > 0)
  record('Replay over four steps warns, cancel retains state, confirm resets streak and shows interstitial')
  await press('restart')
  assert(!(await page.locator('#ad').isVisible()))
  assert.equal((await saved()).ads.lastAd, reset.ads.lastAd)
  record('Immediate second replay suppressed')
  const four = fixture(18, 4)
  four.s.ads.removed = true
  four.s.g.streak = 2
  await seed(four.s)
  await press('restart')
  assert(!(await action('confirmRestart').count()))
  assert.equal((await saved()).g.streak, 2)
  assert.equal((await saved()).run?.turns.length, 0)
  assert(!(await page.locator('#banner').isVisible()))
  assert(!(await page.locator('#ad').isVisible()))
  record('At four steps replay keeps streak; ad removal suppresses banner and interstitial')
}

async function rewards() {
  const { s, r } = fixture(6, 1)
  r.undo = 0
  s.g.shuffles = 0
  await seed(s)
  assert(await page.locator('#banner').isVisible())
  await press('settings')
  await press('remove')
  await capture('mock-purchase')
  await press('buy')
  assert((await saved()).ads.removed)
  assert(!(await page.locator('#banner').isVisible()))
  await page.reload()
  await wait(600)
  assert(!(await page.locator('#banner').isVisible()))
  assert((await read()).s.ads.removed)
  record('Mock ad removal persists across offline reload and hides the banner')
  await press('undo')
  await adShown()
  await adClosed()
  const restored = await saved()
  assert.equal(restored.run!.undo, 5)
  assert.equal(restored.run!.turns.length, 1)
  record('Voluntary undo remains available after ad removal', {
    uses: restored.run?.undo,
    steps: restored.run?.turns.length,
  })
  await wait(480)
  const target = restored.run!.board.tubes.findIndex(eligible)
  assert(target >= 0)
  await press('shuffle')
  await adShown()
  await adClosed()
  await tube(target)
  await wait(1100)
  const shuffled = await saved()
  assert.equal(shuffled.run?.turns.at(-1)?.record.kind, 'shuffle')
  assert.equal(shuffled.g.shuffles, 0)
  assert(shuffled.ads.lastReward > restored.ads.lastReward)
  record('Voluntary shuffle after depletion creates one reversible shuffle')
  await press('skip')
  await press('confirmSkip')
  await adShown()
  await adClosed()
  const skipped = await saved()
  assert.equal(skipped.g.level, 7)
  assert.equal(skipped.g.coins, s.g.coins)
  assert.equal(skipped.g.wins, s.g.wins)
  record('Skip advances campaign without issuing win or coins')
  const end = fixture(6, null)
  end.s.g.coinProgress = 3
  await seed(end.s)
  await tube(end.last.from)
  await wait(120)
  await tube(end.last.to)
  await action('double').waitFor()
  await wait(550)
  const earned = await saved()
  assert.equal(earned.g.coins, 110)
  await press('double')
  await adShown()
  await adClosed()
  await wait(500)
  const doubled = await saved()
  assert.equal(doubled.g.coins, 220)
  assert.equal(doubled.g.claimedSessionIds.length, 1)
  await page.reload()
  await action('next').waitFor()
  assert.equal((await saved()).g.coins, 220)
  assert.equal((await saved()).g.claimedSessionIds.length, 1)
  assert((await saved()).run?.result?.doubled)
  record('Four-level chest doubled once, offline reload preserved receipt', { original: 110, doubled: 220 })
}
async function calendar() {
  const s = migrate({ level: 18 })
  const d = new Date()
  d.setDate(1)
  d.setMonth(d.getMonth() - 1)
  const month = localDay(d.getTime()).slice(0, 7)
  const day = month + '-07'
  s.g.crowns = Array.from({ length: 6 }, (_, i) => month + '-0' + (i + 1))
  s.g.lastCheck = dateAgo(1)
  s.g.checkDays = 6
  const run = begin({ level: 7, day, mode: 3 })
  const { path } = solve(run.board)
  for (const { from, to } of path.slice(0, -1)) apply(run, move(run.board, from, to))
  s.run = run
  s.page = 'play'
  await seed(s)
  const { from, to } = path.at(-1)!
  await tube(from)
  await wait(120)
  await tube(to)
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('moon-marbles')!).g.crowns.length === 7)
  await wait(1900)
  const result = await saved()
  assert.equal(result.g.gems, 1)
  assert.equal(result.g.tubes, s.g.tubes + 2)
  assert.equal(result.g.checkDays, 7)
  assert.equal(result.g.crowns.at(-1), day)
  assert.equal(result.g.level, 18)
  assert.equal(result.g.weekly?.score, 1)
  assert.equal(result.g.daily?.score, 5)
  await capture('calendar-rewards')
  await page.reload()
  await wait(600)
  const reloaded = await saved()
  assert.equal(reloaded.g.tubes, result.g.tubes)
  assert.equal(reloaded.g.coins, result.g.coins)
  assert.equal(reloaded.g.gems, result.g.gems)
  assert.equal(reloaded.g.weekly?.score, 1)
  assert.equal(reloaded.g.daily?.score, 5)
  record('Calendar seventh crown, seven-day chest, both ladder scores survive offline reload exactly once', {
    day,
    gems: 1,
    tubes: 2,
    weeklyWins: 1,
    dailyPoints: 5,
  })
}
const suites = { social, adBoundary, adRollback, replay, rewards, calendar }
const runOnly = process.argv.slice(2)
if (runOnly.length) assert(runOnly.every((key) => Object.hasOwn(suites, key)))
const failures: { suite: string; error: string }[] = []
try {
  for (const [name, test] of Object.entries(suites)) {
    if (runOnly.length && !runOnly.includes(name)) continue
    try {
      console.log('Running', name)
      await test()
    } catch (e) {
      console.error(name, e)
      failures.push({ suite: name, error: e instanceof Error ? e.message.slice(0, 400) : String(e) })
      await capture('failure-' + name).catch(() => {})
    }
  }
  const ok = !failures.length && !issues.length
  const report = {
    ...device,
    startedFrom: 'Individual local save fixtures; generated solution prefixes for campaign checks',
    suites: runOnly.length ? runOnly : Object.keys(suites),
    checks,
    issues,
    failures,
    ok,
  }
  const file = out + '/' + (runOnly.length ? runOnly.join('-') : 'results') + '.json'
  writeFileSync(file, JSON.stringify(report, null, 2) + '\n')
  console.log(file, ok ? 'PASS' : 'FAIL', checks.length, 'checks', issues)
  if (!ok) process.exitCode = 1
} finally {
  await browser.close()
}
