/** BUILD defaults to dist/index.html. Fixtures only load the board up to the
 * move of interest. Chrome receives actual mouse clicks on the tube and Undo.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { Flags, type RecordStep } from '../src/contracts'
import { apply, begin } from '../src/run'
import { move, won } from '../src/core/board'
import { solve } from '../src/core/solver'
import { migrate, type Save } from '../src/systems'

interface Scenario {
  name: string
  flag: Flags
  depth?: 6 | 8
  sound: string
  match: (step: RecordStep) => boolean
}
const scenarios: Scenario[] = [
  {
    name: 'question',
    flag: Flags.Question,
    sound: 'pipe_clk',
    match: (r) => r.revealedQuestionBallIds.length > 0,
  },
  { name: 'vine', flag: Flags.Vine, sound: 'vine', match: (r) => r.unlockedVineTubeIds.length > 0 },
  {
    name: 'curtain',
    flag: Flags.Curtain,
    sound: 'curtain_open',
    match: (r) => r.unlockedCurtainTubeIds.length > 0,
  },
  {
    name: 'frozen',
    flag: Flags.Frozen,
    sound: 'ice_crack',
    match: (r) => r.thawedFrozenDeltas.some((t) => t.prevIce === 2),
  },
  {
    name: 'cookie',
    flag: Flags.Cookie,
    sound: 'collect_coin',
    match: (r) => r.colorId === r.before.cookie && r.wasTargetCompletedAfter,
  },
  {
    name: 'limit',
    flag: Flags.LimitOut,
    sound: 'limit_vine_break',
    match: (r) => r.limitOutTubeId !== undefined,
  },
  {
    name: 'magnet',
    flag: Flags.Magnet,
    sound: 'magnet',
    match: (r) => r.kind === 'magnet' && !!r.magnetSnapshot?.length,
  },
  ...([6, 8] as const).map((depth) => ({
    name: 'tall-' + depth,
    depth,
    flag: Flags.None,
    sound: 'ball',
    match: (r: RecordStep) => r.count === depth - 1,
  })),
]
function fixture(test: Scenario) {
  for (let seed = 0; seed < 30; seed++) {
    const run = begin({
      level: 12,
      mode: test.depth ? 2 : 1,
      flags: test.flag,
      depth: test.depth ?? 4,
      colors: 5,
      seed,
    })
    const { path, status } = solve(run.board)
    assert.equal(status, 'Solvable')
    for (const { from, to } of path) {
      const step = move(run.board, from, to)
      if (test.match(step) && !won(step.after)) {
        const s = migrate({ level: 12 })
        s.run = run
        s.page = 'play'
        return { s, step, seed }
      }
      apply(run, step)
    }
  }
  throw new Error(test.name + ' could not find a reversible sample')
}
interface Game {
  s: Save
  selected: number
  busy: boolean
  sound: { events: { name: string; pitch: number }[]; state: string }
  render: {
    tubes: Array<{ x: number; y: number }>
    flights: Array<{ end: number }>
    pools: { timing: { land: number; contact: number; frame: number } | null }
  }
}
const out = 'output/playwright/variants'
mkdirSync(out, { recursive: true })
const build = resolve(process.env.BUILD ?? 'dist/index.html')
const hash = () => createHash('sha256').update(readFileSync(build)).digest('hex')
const viewport = { width: 375, height: 812 }
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const issues: string[] = []
const checks: unknown[] = []
const report = {
  buildSha256: hash(),
  browser: browser.version(),
  viewport,
  offline: true,
  transport: 'file:',
  setup:
    'Generated, solved prefix via localStorage once per isolated context. Subsequent actions are viewport mouse clicks with real browser time. Audio events are Web Audio scheduling observations.',
  checks,
  issues,
  ok: false,
}
const serialized = (value: unknown) => JSON.parse(JSON.stringify(value))
async function check(test: Scenario) {
  const { s, step, seed } = fixture(test)
  const ctx = await browser.newContext({ viewport, offline: true })
  const page = await ctx.newPage()
  page.setDefaultTimeout(6000)
  page.on('console', (m) => {
    if (m.type() === 'error') issues.push(test.name + ' ' + m.text().slice(0, 150))
  })
  page.on('pageerror', (e) => issues.push(test.name + ' ' + e.message))
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) issues.push(test.name + ' external request')
  })
  const wait = (ms: number) => page.waitForTimeout(ms)
  const read = () => page.evaluate(() => (window as unknown as { inspectGame: () => Game }).inspectGame())
  const saved = () => page.evaluate<Save>(() => JSON.parse(localStorage.getItem('moon-marbles')!))
  const action = (a: string) => page.locator('[data-act="' + a + '"]:visible').last()
  const shot = (tag: string) =>
    page.screenshot({ path: out + '/' + test.name + '-' + tag + '.jpg', quality: 92 })
  const tap = async (i: number) => {
    const { x, y } = (await read()).render.tubes[i]
    await page.mouse.click(x, y)
  }
  const transfer = async () => {
    await tap(step.fromTube)
    await wait(140)
    assert.equal((await read()).selected, step.fromTube)
    await tap(step.toTube)
  }
  try {
    await ctx.addInitScript((data) => {
      if (location.protocol === 'file:' && !sessionStorage.getItem('loaded')) {
        localStorage.setItem('moon-marbles', JSON.stringify(data))
        sessionStorage.setItem('loaded', 'yes')
      }
    }, s)
    await page.goto(pathToFileURL(build).href)
    await page.waitForFunction(
      () => typeof (window as unknown as { inspectGame?: unknown }).inspectGame === 'function',
    )
    assert.equal(await page.evaluate(() => navigator.onLine), false)
    await wait(560)
    assert.deepEqual((await saved()).run!.board, serialized(step.before))
    await shot('before')
    const locked = step.before.tubes.findIndex((t) => t.vine || t.curtain || t.balls.at(-1)?.ice)
    if (locked !== -1) {
      await tap(locked)
      const state = await read()
      assert.equal(state.selected, -1)
      assert(state.sound.events.some((e) => e.name === 'invalid_bump'))
      assert.deepEqual((await saved()).run!.board, serialized(step.before))
      await wait(190)
    }
    await transfer()
    const moving = await read()
    const expectedCount = step.count + (step.magnetSnapshot?.length || 0)
    assert.equal(moving.render.flights.length, expectedCount)
    if (test.depth) {
      const ends = moving.render.flights.map((f) => f.end)
      for (let i = 1; i < ends.length; i++) assert(Math.abs(ends[i] - ends[i - 1] - 45) < 0.001)
    }
    if (test.flag === Flags.Magnet) assert(moving.busy)
    await wait(test.flag === Flags.Magnet ? 360 : 110)
    await shot('effect')
    if (test.flag === Flags.Cookie) {
      await action('crack').waitFor()
      await wait(300)
      await action('crack').click()
      await wait(1020)
      await shot('fortune')
      await action('done').click()
      await wait(330)
      assert.equal((await saved()).g.coins, s.g.coins + 25)
    } else {
      await wait(test.flag === Flags.Magnet ? 1220 : 870)
    }
    const after = await read()
    assert(!after.busy)
    assert.equal(after.sound.state, 'running')
    const { events } = after.sound
    assert(
      events.some((e) => e.name === test.sound),
      test.name + ' missing ' + test.sound,
    )
    if (test.flag === Flags.Question) assert(events.some((e) => e.name === 'pipe_clk' && e.pitch === 1.15))
    if (step.wasTargetCompletedAfter) {
      const t = after.render.pools.timing
      assert(t && Math.abs(t.contact - t.land - 360) < 0.001)
      assert(events.some((e) => e.name === 'TubeComplete'))
    }
    assert.deepEqual((await saved()).run!.board, serialized(step.after))
    assert.equal(after.s.run!.turns.length, s.run!.turns.length + 1)
    await shot('after')
    await action('undo').click()
    await wait(680)
    const undone = await saved()
    assert.deepEqual(undone.run!.board, serialized(step.before))
    assert.equal(undone.run!.turns.length, s.run!.turns.length)
    assert.equal(undone.run!.undo, s.run!.undo - 1)
    assert((await read()).sound.events.some((e) => e.name === 'undo'))
    if (test.flag === Flags.Cookie) {
      assert(undone.run!.cookie)
      await page.reload()
      await action('undo').waitFor()
      await wait(610)
      await transfer()
      await wait(1790)
      assert.equal(await action('crack').count(), 0)
      assert.equal((await saved()).g.coins, s.g.coins + 25)
      assert.deepEqual((await saved()).run!.board, serialized(step.after))
    }
    const result = {
      name: test.name,
      seed,
      flags: step.before.flags,
      capacity: step.before.tubes[0].capacity,
      prefixMoves: s.run!.turns.length,
      from: step.fromTube,
      to: step.toTube,
      lockedTap: locked === -1 ? undefined : locked,
      flights: moving.render.flights.length,
      landingsMs: moving.render.flights.map((f) => Math.round(f.end - moving.render.flights[0].end)),
      reveal: step.revealedQuestionBallIds,
      thaw: step.thawedFrozenDeltas,
      vine: step.unlockedVineTubeIds,
      curtain: step.unlockedCurtainTubeIds,
      limitRemaining: step.after.tubes[step.fromTube].limit,
      magnetBalls: step.magnetSnapshot?.length,
      earningsAfterUndoReloadAndRetry: test.flag === Flags.Cookie ? 25 : undefined,
      impact: after.render.pools.timing,
      events: events.map((e) => e.name),
      undoRestoredBoard: true,
    }
    checks.push(result)
    console.log(test.name, 'PASS')
  } catch (e) {
    await shot('failure').catch(() => {})
    throw e
  } finally {
    await ctx.close()
  }
}
try {
  for (const scenario of scenarios) {
    try {
      await check(scenario)
    } catch (e) {
      console.error(scenario.name, e)
      issues.push(scenario.name + ' ' + String(e).slice(0, 330))
    }
  }
  if (report.buildSha256 !== hash()) issues.push('Build file changed while testing')
  report.ok = !issues.length && checks.length === scenarios.length
  writeFileSync(out + '/results.json', JSON.stringify(report, null, 2) + '\n')
  if (!report.ok) process.exitCode = 1
} finally {
  await browser.close()
}
