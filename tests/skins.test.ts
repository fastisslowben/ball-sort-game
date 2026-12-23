import assert from 'node:assert/strict'
import test from 'node:test'
import { access, catalog, defaultSkins, equip, skin, styleFor } from '../src/skins'
import type { Skins } from '../src/contracts'

const categories = Object.keys(catalog) as (keyof Skins)[]

test('Wardrobe has 76 distinct IDs, preview recipes and valid prices / thresholds', () => {
  assert.deepEqual(
    categories.map((key) => catalog[key].length),
    [16, 20, 37, 3],
  )
  assert.equal(
    new Set(
      Object.values(catalog)
        .flat()
        .map((item) => item.id),
    ).size,
    76,
  )
  for (const category of categories) {
    const looks = new Set<string>()
    for (const item of catalog[category]) {
      assert.equal(skin(item.id, category), item)
      assert.ok(Number.isInteger(item.level) && item.level >= 1)
      const style = styleFor({ ...defaultSkins, [category]: item.id })
      const look = {
        tube: style.tube + ' ' + style.tubeFilter,
        ball: style.ballFilter,
        theme: style.bg + ' ' + style.filter,
        effect: item.id,
      }[category]
      assert.ok(!look.includes('undefined'))
      looks.add(look)
    }
    assert.equal(looks.size, catalog[category].length)
  }
  assert.deepEqual(
    styleFor({ tube: 'old', ball: 'old', theme: 'old', effect: 'old' }),
    styleFor(defaultSkins),
  )
})

test('Four slots mix independently, with ownership before tier, ad and coin gates', () => {
  const g = { level: 1, coins: 599, owned: ['THEME_36'] }
  const s = { ...defaultSkins }
  assert.equal(access(g, s, catalog.tube[2]), 'level')
  assert.equal(equip(g, s, catalog.tube[11], 'coin'), false)
  assert.equal(g.coins, 599)
  assert.equal(equip(g, s, catalog.theme[36], 'equip'), true)
  g.coins = 600
  assert.equal(equip(g, s, catalog.tube[11], 'coin'), true)
  assert.equal(equip(g, s, catalog.tube[11], 'coin'), false)
  assert.equal(g.coins, 0)
  assert.equal(equip(g, s, catalog.tube[3], 'ad'), false)
  assert.equal(equip(g, s, catalog.effect[2], 'equip'), false)
  assert.equal(equip(g, s, catalog.effect[2], 'ad'), true)
  assert.equal(equip(g, s, catalog.ball[18], 'ad'), false)
  assert.equal(equip(g, s, catalog.ball[15], 'equip'), true)
  assert.deepEqual(s, { theme: 'THEME_36', tube: 'TUBE_11', ball: 'BALL_15', effect: 'EFFECT_candle' })
  g.level = 28
  assert.equal(equip(g, s, catalog.tube[3], 'ad'), true)
  assert.equal(equip(g, s, catalog.tube[11], 'equip'), true)
  assert.equal(g.coins, 0)
})

function rgb(hex: string) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
}
function relativeLuminance(rgb: number[]) {
  return rgb.reduce(
    (sum, c, i) =>
      sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4),
    0,
  )
}
// CSS filter matrices operate in sRGB. Test the recolored tones before adding the HUD protection.
function filtered(hex: string, filter: string) {
  let [r, g, b] = rgb(hex)
  const clip = (x: number) => Math.max(0, Math.min(1, x))
  for (const [, fn, param] of filter.matchAll(/([a-z-]+)\((-?[.\d]+)(?:deg)?\)/g)) {
    const v = Number(param)
    const l = 0.213 * r + 0.715 * g + 0.072 * b
    if (fn === 'sepia') {
      const sepia = [
        0.393 * r + 0.769 * g + 0.189 * b,
        0.349 * r + 0.686 * g + 0.168 * b,
        0.272 * r + 0.534 * g + 0.131 * b,
      ]
      ;[r, g, b] = [r, g, b].map((x, i) => clip(x * (1 - v) + sepia[i] * v))
    } else if (fn === 'saturate') {
      ;[r, g, b] = [r, g, b].map((x) => clip(l + (x - l) * v))
    } else if (fn === 'hue-rotate') {
      const c = Math.cos((v * Math.PI) / 180),
        s = Math.sin((v * Math.PI) / 180)
      const offset = [
        -0.213 * r - 0.715 * g + 0.928 * b,
        0.143 * r + 0.14 * g - 0.283 * b,
        -0.787 * r + 0.715 * g + 0.072 * b,
      ]
      ;[r, g, b] = [r, g, b].map((x, i) => clip(l + (x - l) * c + offset[i] * s))
    } else assert.fail('Unverified theme filter ' + fn)
  }
  return [r, g, b]
}
test('Contrast for all theme recipes at top and middle including amber and mint protection', () => {
  for (const theme of catalog.theme) {
    const style = styleFor({ ...defaultSkins, theme: theme.id })
    const hud = relativeLuminance(rgb(style.hud))
    for (const hex of [style.top, style.center]) {
      const background = filtered(hex, style.filter)
      if (style.shade !== 'transparent') {
        const [r, g, b, a] = style.shade.slice(5, -1).split(',').map(Number)
        for (const [idx, channel] of [r, g, b].entries())
          background[idx] = background[idx] * (1 - a) + (channel / 255) * a
      }
      const l = relativeLuminance(background)
      const ratio = (Math.max(l, hud) + 0.05) / (Math.min(l, hud) + 0.05)
      assert.ok(ratio >= 4.5, theme.name + ' ' + ratio)
    }
  }
})
