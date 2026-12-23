import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import type { Save } from '../src/systems'
import { solve } from '../src/core/solver'
import type { Box } from '../src/layout'
type Event = { name: string; pitch: number; at: number }
type State = {
  now: number
  selected: number
  solution: string
  selecting: boolean
  busy: boolean
  until: number
  s: Save
  render: {
    tubes: Box[]
    flights: { arcStart: number; end: number }[]
    pools: {
      timing: { contact: number; frame: number; land: number; effect: string }
      stars: { live: number }
    }
  }
  sound: {
    events: Event[]
    state: string
    decoded: string[]
    failed: string[]
    musicGain: number
    voices: number
  }
}
const dir = 'output/playwright/play'
mkdirSync(dir, { recursive: true })
const file = resolve(process.env.BUILD || 'dist/index.html')
const browser = await chromium.launch({ channel: 'chrome' })
const context = await browser.newContext({
  viewport: { width: 375, height: 812 },
  offline: true,
  hasTouch: true,
})
const page = await context.newPage()
page.setDefaultTimeout(6500)
const issues: string[] = []
const checks: unknown[] = []
const record = (label: string, evidence: unknown = true) => {
  checks.push({ label, evidence })
  console.log(label)
}
page.on('console', (m) => {
  if (m.type() === 'error') issues.push(m.text().slice(0, 100))
})
page.on('pageerror', (e) => issues.push(e.message))
page.on('request', (r) => {
  if (/^https?:/.test(r.url())) issues.push(r.url().slice(0, 70))
})
const view = (): Promise<State> => page.evaluate(() => (window as any).inspectGame())
const press = async (key: string, delay = 270) => {
  await page
    .locator('[data-act="' + key + '"]:visible')
    .last()
    .click()
  await wait(delay)
}
const wait = (ms: number) => page.waitForTimeout(ms)
const lab = async (key: string, delay = 450) => {
  await press('settings')
  await press('qa')
  await press(key, delay)
}
const save = (): Promise<Save> => page.evaluate(() => JSON.parse(localStorage.getItem('moon-marbles')!))
const shot = (name: string) => page.screenshot({ path: dir + '/' + name + '.jpg', quality: 92 })
const touch = async (i: number) => {
  const b = (await view()).render.tubes[i]
  await page.touchscreen.tap(b.x, b.y)
}
const tap = async (i: number) => {
  const b = (await view()).render.tubes[i]
  await page.mouse.click(b.x, b.y)
}
const boot = async () => {
  await page.waitForFunction(() => !!(window as any).inspectGame)
  await wait(600)
}
const reload = async () => {
  await page.reload()
  await boot()
}
const cues = async () => (await view()).sound.events.map((e) => e.name)
const adHidden = async () => assert.equal(await page.isVisible('#ad'), false)
try {
  await page.goto(pathToFileURL(file).href)
  await boot()
  assert.equal(await page.evaluate(() => navigator.onLine), false)
  const initial = await save()
  assert.equal(initial.g.level, 1)
  assert.equal(initial.g.tubes, 2)
  assert.equal(initial.page, 'home')
  await press('play', 650)
  await press('shuffle')
  assert.equal((await save()).g.shuffles, initial.g.shuffles)
  await adHidden()
  record('Fresh offline game and unavailable shuffle do not charge')
  await touch(1)
  assert.equal((await view()).selected, 1)
  await wait(120)
  await touch(0)
  await wait(800)
  let state = await view()
  assert.equal(state.s.run?.turns.length, 1)
  const timing = state.render.pools.timing
  assert.ok(Math.abs(timing.contact - timing.land - 360) < 0.01)
  assert.ok(timing.frame >= timing.contact)
  assert.ok(state.render.pools.stars.live > 0)
  assert.equal(state.sound.state, 'running')
  assert.equal(state.sound.failed.length, 0)
  assert.equal(state.sound.decoded.length, 6)
  const events = await cues()
  for (const key of ['SelectTube', 'pipe_clk', 'ball', 'pipe_success', 'TubeComplete', 'Good'])
    assert.ok(events.includes(key), key)
  record('Real touch input and first seal, sound requests and render clock', {
    events,
    timing,
    decoded: state.sound.decoded,
  })
  await page.locator('[data-act=next]').waitFor()
  assert.ok((await view()).now - timing.land >= 1399)
  const receipt = await save()
  assert.equal(receipt.g.level, 2)
  assert.equal(receipt.g.coins, 10)
  assert.ok((await cues()).includes('LevelWin'))
  await reload()
  assert.deepEqual((await save()).g, receipt.g)
  await press('next', 680)
  state = await view()
  assert.equal(state.s.run?.request.level, 2)
  assert.ok(await page.isVisible('#banner'))
  record('Win, reload, receipt, Next and banner', { coins: receipt.g.coins, wins: receipt.g.wins })
  const board = state.s.run!.board
  await tap(2)
  assert.equal((await view()).selected, -1)
  assert.ok((await cues()).includes('invalid_bump'))
  await tap(0)
  await tap(1)
  assert.equal((await view()).selected, 1)
  await tap(1)
  assert.equal((await view()).selected, -1)
  const [a, b] = state.render.tubes
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps: 4 })
  await page.mouse.up()
  assert.equal((await view()).selected, -1)
  record('Empty rejected, switch and cancel, drag out')
  const cdp = await context.newCDPSession(page)
  const p1 = { x: a.x, y: a.y, id: 1 },
    p2 = { x: b.x, y: b.y, id: 2 }
  for (const points of [[p1], [p1, p2]])
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  assert.equal((await view()).selected, 0)
  assert.equal((await view()).s.run?.turns.length, 0)
  record('Two simultaneous browser touch contacts, first only')
  await touch(2)
  await wait(400)
  const one = await save()
  assert.equal(one.run?.turns.length, 1)
  await reload()
  assert.deepEqual((await view()).s.run?.board, one.run?.board)
  await press('undo', 430)
  state = await view()
  assert.deepEqual(state.s.run?.board, board)
  assert.equal(state.s.run?.undo, 4)
  assert.ok(state.s.run!.elapsed >= one.run!.elapsed)
  record('Live board reload, undo and timer', { undo: state.s.run?.undo, elapsed: state.s.run?.elapsed })
  await press('shuffle')
  assert.ok((await view()).selecting)
  await tap(0)
  assert.ok((await view()).busy)
  await tap(1)
  assert.equal((await view()).selected, -1)
  await wait(1000)
  assert.equal((await save()).g.shuffles, initial.g.shuffles - 1)
  assert.notDeepEqual((await view()).s.run?.board, board)
  await press('undo', 1020)
  assert.deepEqual((await view()).s.run?.board, board)
  assert.equal((await save()).g.shuffles, initial.g.shuffles - 1)
  record('Shuffle, locked input, reversible snapshot, consumable retained')
  await press('add', 470)
  await press('add', 480)
  await press('add')
  await adHidden()
  assert.equal((await save()).run?.added, 2)
  assert.equal((await save()).g.tubes, 0)
  await press('restart', 560)
  assert.deepEqual((await view()).s.run?.board, board)
  assert.equal((await save()).g.tubes, 0)
  record('Two tube limit and restart')
  const path = solve(board).path
  for (const { from, to } of path) {
    await tap(from)
    await tap(to)
    await page.waitForFunction(() => {
      const x = (window as any).inspectGame()
      return x.now > x.until + 20
    })
  }
  await page.locator('[data-act=next]').waitFor()
  await wait(380)
  assert.equal((await save()).g.level, 3)
  record('Level two complete via solver path and real clicks', path)
  await press('next')
  await press('settings')
  for (const opt of ['sound', 'vibration', 'music', 'patterns', 'water']) await press(opt)
  await press('close')
  await reload()
  state = await view()
  for (const opt of ['sound', 'music', 'vibration'] as const) {
    assert.equal(state.s.options[opt], false)
    assert.equal(state.s.userManualOverrides[opt], true)
  }
  assert.equal(state.s.options.patterns, true)
  await tap(0)
  await tap(3)
  await wait(660)
  assert.equal((await view()).sound.musicGain, 0)
  assert.deepEqual(await cues(), [])
  await shot('quiet-water')
  await press('settings')
  for (const opt of ['sound', 'music', 'vibration', 'water']) await press(opt)
  await press('close')
  assert.ok((await view()).sound.musicGain > 0)
  record('Manual audio, music, vibration, glyph and water controls persist, silent play and resume')
  await lab('combo', 560)
  const group = (await view()).render.tubes
  for (const i of [0, 1, 2, 3, 4, 5]) await page.mouse.click(group[i].x, group[i].y)
  state = await view()
  assert.equal(state.s.run!.turns.length, 10)
  assert.equal(state.render.flights.length, 6)
  assert.ok(state.now < state.render.flights[0].end)
  for (let i = 0; i < 6; i += 2)
    assert.ok(Math.abs(state.render.flights[i + 1].arcStart - state.render.flights[i].arcStart - 45) < 0.01)
  record('Three pairs in flight together, 45 ms stagger', { now: state.now, flights: state.render.flights })
  await wait(800)
  await shot('combo-3')
  assert.ok((await view()).sound.voices <= 1)
  for (let i = 6; i <= 8; i += 2) {
    await tap(i)
    await tap(i + 1)
    await wait(820)
  }
  await shot('combo-5')
  state = await view()
  const praise = ['Good', 'Amazing', 'Excellent', 'Unbelievable', 'Perfect']
  const calls = state.sound.events.filter((e) => praise.includes(e.name))
  assert.deepEqual(
    calls.map((c) => c.name),
    praise,
  )
  const pitch = state.sound.events.filter((e) => e.name === 'ball').map((e) => e.pitch)
  assert.ok(Math.max(...pitch) > 1)
  record('All five praise calls, rising pitch', { calls, pitch })
  await press('undo', 520)
  assert.equal((await view()).s.run!.combo, 4)
  await tap(8)
  await tap(9)
  await wait(890)
  assert.equal((await view()).s.run!.combo, 5)
  record('Undo and seal again')
  await lab('blocked', 620)
  assert.equal((await view()).solution, 'ZeroLegalMoves')
  assert.equal(await page.locator('#tools .breath').count(), 1)
  await wait(810)
  assert.ok(await page.isVisible('#tip'))
  await shot('tip')
  await tap(0)
  await tap(1)
  await tap(0)
  assert.ok(await page.isVisible('#scrim'))
  await wait(320)
  await shot('rescue')
  await press('add', 520)
  await page.locator('#ad').waitFor({ state: 'hidden' })
  await wait(450)
  assert.equal((await save()).run?.added, 1)
  await lab('trapped', 450)
  assert.equal((await view()).solution, 'ExhaustedUnsolvable')
  assert.equal(await page.locator('#tools .breath').count(), 0)
  await wait(700)
  assert.equal(await page.locator('#tools .breath').count(), 1)
  record('Immediate and delayed dead ends, pulse, tip, rescue dialog and add')
  const legacy = {
    schemaVersion: 1,
    currentLevel: '21',
    coins: '429',
    wholeTubeState: 2,
    selectedTheme: 'THEME_2',
    vibration_on: false,
    unlockedSkins: ['TUBE_3'],
  }
  const old = await context.newPage()
  old.on('pageerror', (e) => issues.push(e.message))
  await old.addInitScript((data) => {
    if (!sessionStorage.getItem('seed')) {
      localStorage.setItem('moon-marbles', JSON.stringify(data))
      sessionStorage.setItem('seed', 'yes')
    }
  }, legacy)
  await old.goto(pathToFileURL(file).href)
  await old.waitForFunction(() => !!(window as any).inspectGame)
  await old.reload()
  await old.waitForFunction(() => !!(window as any).inspectGame)
  const migrated: Save = await old.evaluate(() => (window as any).inspectGame().s)
  assert.equal(migrated.schemaVersion, 3)
  assert.equal(migrated.g.level, 21)
  assert.equal(migrated.g.coins, 429)
  assert.equal(migrated.options.vibration, false)
  assert.equal(migrated.skins.theme, 'THEME_2')
  assert.ok(migrated.g.owned.includes('TUBE_3'))
  assert.equal(migrated.difficultyAssistState.replays, 2)
  record('Legacy save migrated twice safely', {
    version: migrated.schemaVersion,
    level: migrated.g.level,
    coins: migrated.g.coins,
    skin: migrated.skins.theme,
  })
  assert.deepEqual(issues, [])
  const evidence = {
    browser: browser.version(),
    offline: true,
    buildSha256: createHash('sha256').update(readFileSync(file)).digest('hex'),
    checks,
    issues,
  }
  writeFileSync(dir + '/results.json', JSON.stringify(evidence, null, 2))
} catch (error) {
  await page.screenshot({ path: 'tmp/e2e-error.jpg' })
  console.error(issues)
  throw error
} finally {
  await browser.close()
}
