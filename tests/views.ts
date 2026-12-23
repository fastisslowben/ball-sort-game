import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { chromium } from 'playwright'
import { migrate } from '../src/systems'
import { mainRequest, begin } from '../src/run'
import { generate } from '../src/levels'
const build = resolve(process.env.BUILD || 'dist/index.html')
const hash = createHash('sha256').update(readFileSync(build)).digest('hex')
const browser = await chromium.launch({ channel: 'chrome' })
const errors: string[] = []
const screens: unknown[] = []
const root = 'output/playwright'
const sizes = [
  [360, 640],
  [375, 812],
  [1024, 768],
]
async function suite([width, height]: number[]) {
  const dir = root + '/' + width + 'x' + height
  mkdirSync(dir, { recursive: true })
  const ctx = await browser.newContext({ viewport: { width, height }, offline: true })
  const page = await ctx.newPage()
  await page.addInitScript(
    "window.__name = (x) => x; const fixture=sessionStorage.getItem('screen'); if (fixture) localStorage.setItem('moon-marbles',fixture)",
  )
  const wait = (ms = 300) => page.waitForTimeout(ms)
  page.setDefaultTimeout(6000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 100))
  })
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url().slice(0, 100))
  })
  const act = async (key: string, delay = 310) => {
    await page
      .locator('[data-act="' + key + '"]:visible')
      .last()
      .click()
    await wait(delay)
  }
  async function capture(name: string) {
    const result = await page.evaluate(() => {
      const bounds = (el: Element) => el.getBoundingClientRect()
      const visible = (el: Element) => el.getClientRects().length > 0
      const overlaps = (a: DOMRect, b: DOMRect) =>
        Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
        Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
      const failures: string[] = []
      const header = document.querySelector('header')!
      const tools = document.querySelector('#tools')
      const modal = document.querySelector('section')
      const banner = document.querySelector('#banner')!
      const area = modal || document.querySelector('main')!
      const controls = [...area.querySelectorAll('button,input,select,#stars,.purse,.hero')].filter(visible)
      controls.forEach((el, i) => {
        const box = bounds(el)
        const key = el.getAttribute('data-act') || el.className
        if (box.x < -0.5 || box.right > innerWidth + 0.5) failures.push('width ' + key)
        if (!modal && (box.y < 0 || box.bottom > innerHeight)) failures.push('height ' + key)
        if (!modal && visible(banner) && overlaps(box, bounds(banner))) failures.push('ad ' + key)
        if (modal && box.height < 20) failures.push('tiny ' + key)
        for (const prev of controls.slice(0, i)) {
          if (!el.contains(prev) && !prev.contains(el) && overlaps(box, bounds(prev)))
            failures.push('overlap ' + key + ' ' + (prev.getAttribute('data-act') || prev.className))
        }
      })
      if (modal) {
        const b = bounds(modal)
        if (b.height > 0.82 * innerHeight + 0.5 || b.y < 0 || b.bottom > innerHeight)
          failures.push('dialog size')
      }
      const boxes = tools && !modal ? JSON.parse((window as any).render_game_to_text()).tubes : []
      for (const box of boxes) {
        if (box.hitW < 36.8 || box.x - box.hitW * 0.5 < 0 || box.x + box.hitW * 0.5 > innerWidth + 0.01)
          failures.push('hit')
        if (
          box.y - box.h * 0.5 - box.d * 1.45 < bounds(header).bottom - 0.01 ||
          box.y + box.h * 0.5 > bounds(tools!).top
        )
          failures.push('board')
        for (const other of boxes)
          if (
            other !== box &&
            Math.abs(box.x - other.x) < (box.w + other.w) / 2 &&
            Math.abs(box.y - other.y) < (box.h + other.h) / 2
          )
            failures.push('tube collision')
      }
      return {
        failures,
        buttons: controls.length,
        tubes: boxes.length,
        minHit: boxes.length ? Math.min(...boxes.map((b: { hitW: number }) => b.hitW)) : null,
        diameter: boxes[0]?.d,
        modal: modal?.querySelector('h1')?.textContent,
      }
    })
    if (result.failures.length) errors.push(width + ' ' + name + ' ' + result.failures.join(','))
    screens.push({ width, height, name, ...result })
    await page.screenshot({ path: dir + '/' + name + '.jpg', quality: 93 })
  }
  const open = async () => {
    await page.goto(pathToFileURL(build).href)
    await page.waitForFunction(() => !!(window as any).inspectGame)
    await wait(670)
  }
  await open()
  await capture('01-home')
  await act('play', 650)
  await capture('02-tutorial')
  const tubes = await page.evaluate(() => JSON.parse((window as any).render_game_to_text()).tubes)
  await page.mouse.click(tubes[1].x, tubes[1].y)
  await wait(160)
  await capture('03-lift')
  await page.mouse.click(tubes[0].x, tubes[0].y)
  await wait(920)
  await capture('04-seal')
  await wait(2040)
  await capture('05-win')
  const seed = migrate({ level: 18, streak: 1, coins: 1200 })
  await page.evaluate((s) => sessionStorage.setItem('screen', JSON.stringify(s)), seed)
  await open()
  await capture('06-home-active')
  for (const name of ['shop', 'daily', 'streak', 'checkin', 'dayRank', 'weekRank', 'wheel', 'settings']) {
    await act(name, ['streak', 'checkin'].includes(name) ? 1000 : 370)
    await capture(name)
    if (name === 'shop') {
      for (const key of ['ball', 'theme', 'effect']) {
        await act(key)
        await capture('shop-' + key)
      }
    }
    if (name === 'settings') {
      await act('qa')
      await capture('lab')
    }
    await act('close')
  }
  for (const [name, req] of [
    ['five', mainRequest(3, false)],
    ['fourteen', { level: 60, mode: 1, colors: 12, empty: 2, flags: 0 }],
    ['fifteen', { level: 60, mode: 1, colors: 12, empty: 3, flags: 0 }],
    ['six-high', { level: 45, mode: 2, depth: 6, flags: 0 }],
    ['eight-high', { level: 60, mode: 2, depth: 8, flags: 0 }],
    ['mint-patterns', { level: 12, mode: 1, flags: 0 }],
    ['modifiers', { level: 120, mode: 1, flags: 127 }],
    ['water', { level: 7, mode: 4, flags: 0 }],
  ] as const) {
    const s = migrate({ level: req.level })
    s.run = begin(req, generate(req))
    s.page = 'play'
    if (name === 'mint-patterns') {
      s.skins.theme = 'THEME_2'
      s.userManualOverrides.patterns = s.options.patterns = true
    }
    await page.evaluate((s) => sessionStorage.setItem('screen', JSON.stringify(s)), s)
    await open()
    assert.deepEqual(await page.evaluate(() => (window as any).inspectGame().s.run.board), s.run.board)
    await capture(name)
    if (name === 'fifteen') {
      assert.equal(
        await page.evaluate(() => JSON.parse((window as any).render_game_to_text()).tubes.length),
        15,
      )
      await act('shuffle')
      await capture('shuffle')
      await act('cancelShuffle')
    }
    if (name === 'modifiers') {
      await act('rules')
      await capture('rules')
    }
  }
  await ctx.close()
}
try {
  await Promise.all(sizes.map(suite))
  writeFileSync(
    root + '/views.json',
    JSON.stringify({ buildSha256: hash, browser: browser.version(), screens, errors }, null, 2),
  )
  console.log(screens.length, 'viewport captures', errors)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
