import test from 'node:test'
import assert from 'node:assert/strict'
import { layout, hitTest, mouth, raised, slotY, arcRatio, palette } from '../src/layout'

const screens = [
  [360, 640],
  [375, 812],
  [1024, 768],
  [1180, 820],
]
for (const [w, h] of screens) {
  test('Tutorial instruction and pointing hand remain clear at ' + w + 'x' + h, () => {
    const scale = w > h ? h / 1920 : w / 1080
    const header = 172 * scale,
      bottom = h - 408 * scale - 10
    const tubes = [3, 1].map((n) => ({
      capacity: 4,
      balls: Array.from({ length: n }, (_, i) => ({ id: n + '-' + i, color: 1 })),
    }))
    const b = layout({ tubes, flags: 0 }, w, h, header + 12, bottom)[0]
    assert.ok(raised(b) - b.d * (0.53 + arcRatio * 0.5) > header + h * 0.04 + 42)
    assert.ok(b.y + b.h * 0.47 + b.d * 1.55 <= bottom)
  })
  test('Tube envelopes including projected lift and hit targets at ' + w + 'x' + h, () => {
    for (const depth of [4, 6, 8, 9]) {
      for (let n = 2; n <= 18; n++) {
        const scale = w > h ? h / 1920 : w / 1080
        const compact = depth === 8 && h <= 640
        const top = 172 * scale + 16 - (compact ? 12 : 0)
        const bottom = h - (compact ? 58 : 240 * scale) - 168 * scale
        const tubes = Array.from({ length: n }, () => ({ capacity: depth, balls: [] }))
        const boxes = layout({ tubes, flags: 0 }, w, h, top, bottom)
        assert.equal(boxes.length, n)
        for (let i = 0; i < n; i++) {
          const b = boxes[i]
          const info = JSON.stringify({ i, n, depth, b })
          assert.ok(b.hitW >= 36.8, info)
          assert.ok(b.x >= b.hitW / 2 - 1e-5 && b.x + b.hitW / 2 <= w + 1e-5, info)
          assert.ok(raised(b) - b.d * (0.53 + arcRatio * 0.5) >= top - 1e-5, info)
          assert.ok(b.y + b.h / 2 <= bottom + 1e-5, info)
          assert.ok(slotY(b, depth - 1) - b.d * 0.5 > mouth(b), info)
          assert.ok(slotY(b, 0) + b.d * 0.5 < b.y + b.h * 0.5, info)
          assert.equal(hitTest(boxes, b.x, b.y), i)
          assert.equal(hitTest(boxes, b.x, raised(b), i), i)
          for (const s of [-1, 1]) {
            assert.equal(hitTest(boxes, b.x + s * (b.hitW * 0.5 - 0.01), slotY(b, 0)), i)
          }
          for (let j = 0; j < i; j++) {
            const a = boxes[j]
            if (a.y === b.y) assert.ok(b.x - a.x >= Math.max(b.hitW - 1e-5, b.w + 0.098 * b.d), info)
            else assert.ok(raised(b) - b.d * (0.53 + 0.25) >= a.y + a.h / 2 - 1e-5, info)
          }
        }
      }
    }
  })
}

test('Partial extra tubes retain floor, all optical colour IDs are stable', () => {
  const caps = [4, 4, 4, 4, 4, 4, 1]
  const b = layout({ tubes: caps.map((capacity) => ({ capacity, balls: [] })), flags: 0 }, 360, 640, 90, 470)
  assert.ok(Math.abs(b[6].y + b[6].h / 2 - b[5].y - b[5].h / 2) < 1e-5)
  assert.equal(palette.length, 14)
  assert.equal(palette[1].color, '#F67500')
  assert.equal(palette[13].rim, '#9B3E0F')
  assert.equal(new Set(palette.map((p) => p.glyph)).size, 14)
})

// Opt in with RENDER_QA=1. This exercises the real Canvas renderer in a
// Chromium page, using controlled animation timestamps and then live rAF.
// It measures CPU time spent in frame(), not hardware display performance.
if (process.env.RENDER_QA === '1')
  test('Canvas flight, impact timing, pool lifetime and three-pair frame budget', async () => {
    const { createServer } = await import('vite')
    const { chromium } = await import('playwright')
    const server = await createServer({
      configFile: false,
      server: { host: '127.0.0.1', port: 0, hmr: false },
      appType: 'custom',
    })
    server.middlewares.use('/scene', (_req, res) => {
      res.setHeader('Content-Type', 'text/html')
      res.end('<canvas></canvas>')
    })
    const browser = await chromium.launch(process.env.PW_CHANNEL === 'bundled' ? {} : { channel: 'chrome' })
    try {
      await server.listen()
      const page = await browser.newPage({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2 })
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      await page.goto(server.resolvedUrls!.local[0] + 'scene')
      await page.addScriptTag({ content: 'window.__name = (x) => x' })
      const result = await page.evaluate(async () => {
        const dir = '/src/'
        const { preload } = await import(dir + 'art.ts')
        const { Renderer } = await import(dir + 'render.ts')
        const { move } = await import(dir + 'core/board.ts')
        const { defaultSkins, catalog } = await import(dir + 'skins.ts')
        await preload()
        const r = new Renderer(document.querySelector('canvas'))
        r.resize(375, 812, 90, 662, 324, 77)
        const state = {
          skins: { ...defaultSkins },
          selected: -1,
          shuffle: false,
          guide: -1,
          patterns: false,
          water: false,
        }
        const main = {
          flags: 0,
          tubes: [
            [1, 1],
            [1, 1],
            [3, 3],
            [3, 3],
            [5, 5],
            [5, 5],
            [2, 4, 9, 8],
            [2, 7, 7, 7],
            [2, 9, 6, 4],
            [6, 4, 8, 2],
            [6, 4, 8, 7],
            [9, 8, 6, 9],
            [],
            [],
            [],
          ].map((a, i) => ({
            capacity: 4,
            balls: a.map((color, j) => ({ color, id: i + '-' + j })),
          })),
        }
        // The generated frosted texture has nearly opaque pixels in its
        // centre. Check actual composite pixels for every tube variant.
        const c = document.querySelector('canvas')!.getContext('2d')!
        const contrast = []
        for (const skin of catalog.tube) {
          state.skins.tube = skin.id
          r.spawn(main, 0)
          r.skipIntro()
          r.frame(main, 0, state)
          const read = (i: number) => {
            const b = r.debug().tubes[i]
            return c.getImageData(Math.floor(2 * b.x), Math.floor(2 * (b.y + b.h * 0.5 - 0.62 * b.d)), 1, 1)
              .data
          }
          const a = read(0),
            b = read(2)
          contrast.push(Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]))
        }
        state.skins.tube = defaultSkins.tube
        const checks = []
        for (const effect of ['EFFECT_none', 'EFFECT_stopper', 'EFFECT_candle']) {
          state.skins.effect = effect
          r.spawn(main, 0)
          r.skipIntro()
          r.frame(main, 0, state)
          const move1 = move(main, 0, 1)
          const end = r.step(move1, 0, false, 1)
          const hit = end + (effect === 'EFFECT_none' ? 200 : 360)
          r.frame(move1.after, hit - 1, state)
          const pending = r.debug().pools
          r.frame(move1.after, hit, state)
          const pools = r.debug().pools
          r.frame(move1.after, hit + 590, state)
          r.frame(move1.after, hit + 1500, state)
          const empty = r.debug().pools
          const undo = r.step(move1, hit + 1501, true, 0)
          r.frame(main, hit + 1601, state)
          r.frame(main, hit + 1950, state)
          checks.push({ effect, end, pending, pools, empty, undo })
        }
        state.skins.effect = 'EFFECT_stopper'
        r.spawn(main, 0)
        r.skipIntro()
        r.frame(main, 0, state)
        let board = main
        for (let i = 0; i < 3; i++) {
          const step = move(board, i * 2, i * 2 + 1)
          r.step(step, i * 38, false, i + 1)
          board = step.after
        }
        const paint: number[] = []
        const start = performance.now()
        let age = 0
        while (age < 1800) {
          await new Promise(requestAnimationFrame)
          age = performance.now() - start
          r.frame(board, age, state)
          paint.push(r.debug().paintMs)
        }
        return {
          checks,
          contrast,
          frames: paint.length,
          maxFrame: Math.max(...paint),
          pools: r.debug().pools,
        }
      })
      assert.deepEqual(errors, [])
      assert.equal(result.contrast.length, 16)
      assert.ok(Math.min(...result.contrast) > 90, JSON.stringify(result.contrast))
      for (const check of result.checks) {
        assert.equal(check.end, 265)
        assert.equal(check.undo, 270)
        assert.equal(check.pending.stars.live, 0)
        assert.equal(check.pools.stars.live, 3)
        assert.equal(
          check.pools.timing.contact - check.pools.timing.land,
          check.effect === 'EFFECT_none' ? 200 : 360,
        )
        assert.equal(check.pools.confetti.live, check.effect === 'EFFECT_stopper' ? 24 : 0)
        assert.equal(
          check.pools.spark.live,
          check.effect === 'EFFECT_stopper' ? 10 : check.effect === 'EFFECT_candle' ? 14 : 18,
        )
        for (const pool of ['stars', 'praise', 'confetti', 'spark']) assert.equal(check.empty[pool].live, 0)
      }
      for (const pool of ['stars', 'praise', 'confetti', 'spark']) assert.equal(result.pools[pool].live, 0)
      console.info(
        'Chromium Canvas QA',
        JSON.stringify({
          frames: result.frames,
          maxPaintMs: result.maxFrame,
          skinRGBDelta: result.contrast,
          contacts: result.checks.map((r) => r.pools.timing),
          finalPools: result.pools,
        }),
      )
      assert.ok(result.maxFrame < 16.6)
    } finally {
      await browser.close()
      await server.close()
    }
  })
