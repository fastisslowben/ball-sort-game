import { chromium } from 'playwright'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import type { Save } from '../src/systems'
import { solve } from '../src/core/solver'
const file = resolve(process.env.BUILD || 'dist/index.html')
const dir = 'output/playwright/lab'
mkdirSync(dir, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ offline: true, viewport: { width: 360, height: 640 } })
page.setDefaultTimeout(5200)
const issues: string[] = []
const checks: string[] = []
const record = (name: string) => {
  checks.push(name)
  console.log(name)
}
page.on('pageerror', (e) => issues.push(e.message))
page.on('console', (e) => {
  if (e.type() === 'error') issues.push(e.text().slice(0, 80))
})
page.on('request', (r) => {
  if (/^https?:/.test(r.url())) issues.push(r.url().slice(0, 80))
})
const saved = (): Promise<Save> => page.evaluate(() => JSON.parse(localStorage.getItem('moon-marbles')!))
const press = async (act: string, ms = 270) => {
  await page
    .locator('[data-act="' + act + '"]:visible')
    .last()
    .click()
  await page.waitForTimeout(ms)
}
const lab = async () => {
  await press('settings')
  await press('qa')
}
const jump = async (n: number) => {
  await page.locator('#jump').fill(String(n))
  await press('jump', 550)
}
const tap = async (i: number) => {
  const { x, y } = await page.evaluate((i) => (window as any).inspectGame().render.tubes[i], i)
  await page.mouse.click(x, y)
}
const shot = (name: string) => page.screenshot({ path: dir + '/' + name + '.jpg', quality: 92 })
try {
  await page.goto(pathToFileURL(file).href)
  await lab()
  await page.selectOption('#mock', 'fail')
  await press('tryAd', 800)
  assert.equal((await saved()).ads.lastReward, 0)
  await page.selectOption('#mock', 'ok')
  await press('tryAd', 1850)
  assert.ok((await saved()).ads.lastReward > 0)
  await press('cool')
  assert.ok(Date.now() - (await saved()).ads.lastReward >= 61000)
  await press('adSwitch')
  assert.ok((await saved()).ads.removed)
  await jump(18)
  assert.equal((await saved()).run!.request.level, 18)
  assert.equal(await page.isVisible('#banner'), false)
  record('QA video callback failure, success, +61 s, ad switch and jump')
  await lab()
  await press('checkreset')
  assert.equal((await saved()).g.checkDays, 6)
  await press('empty')
  assert.equal((await saved()).run!.undo, 0)
  await press('fill')
  assert.equal((await saved()).run!.undo, 5)
  await press('candle')
  await press('combo', 580)
  await tap(0)
  await tap(1)
  await page.waitForTimeout(910)
  const t = await page.evaluate(() => (window as any).inspectGame().render.pools.timing)
  assert.equal(t.effect, 'EFFECT_candle')
  assert.ok(Math.abs(t.contact - t.land - 360) < 0.001)
  await shot('candle')
  record('Reset check-in and races, tools, candle impact')
  for (const flag of [1, 2, 4, 8, 16, 32, 64]) {
    await lab()
    await press('flag' + flag, 500)
    assert.equal((await saved()).run!.board.flags, flag)
  }
  record('Seven distinct modifier buttons and generated boards')
  await lab()
  await press('tall', 550)
  assert.equal((await saved()).run!.board.tubes[0].capacity, 8)
  await lab()
  await press('six', 550)
  assert.equal((await saved()).run!.board.tubes[0].capacity, 6)
  await lab()
  await press('dense', 550)
  assert.equal((await saved()).run!.board.tubes.length, 15)
  record('Six/eight high and 15 tube extreme jump')
  await lab()
  await jump(6)
  await press('settings')
  await press('segments')
  await press('close')
  for (let i = 1; i <= 4; i++) {
    await press('add', 530)
    assert.equal((await saved()).run!.board.tubes.at(-1)!.capacity, i)
    assert.equal((await saved()).run!.added, 1)
  }
  record('One extra tube extended slot by slot')
  await press('restart', 550)
  for (let iteration = 0; iteration < 2; iteration++) {
    const path = solve((await saved()).run!.board).path
    for (const { from, to } of path.slice(0, 5)) {
      await tap(from)
      await tap(to)
      await page.waitForFunction(() => {
        const x = (window as any).inspectGame()
        return x.now > x.until + 20
      })
    }
    assert.equal((await saved()).run!.turns.length, 5)
    await press('restart', 600)
  }
  assert.equal(await page.locator('section h1').innerText(), 'A little help')
  await shot('assist')
  await press('accept', 500)
  const assisted = await saved()
  assert.equal(assisted.run!.board.tubes.length, assisted.run!.initial.tubes.length + 1)
  assert.equal(assisted.g.tubes, 1)
  record('Second valid replay offered and granted a free tube')
  assert.deepEqual(issues, [])
  writeFileSync(
    dir + '/results.json',
    JSON.stringify(
      {
        browser: browser.version(),
        buildSha256: createHash('sha256').update(readFileSync(file)).digest('hex'),
        checks,
        candle: t,
        issues,
      },
      null,
      2,
    ),
  )
} catch (error) {
  await page.screenshot({ path: 'tmp/lab-error.jpg' })
  throw error
} finally {
  await browser.close()
}
