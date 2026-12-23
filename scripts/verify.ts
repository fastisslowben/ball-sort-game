/** Confirm that every browser report is for this exact portable HTML. */
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { palette } from '../src/layout'
import { catalog } from '../src/skins'
import { BehavioralFeedbackRules, AddTubeConfig, IadsConfigV2 } from '../src/systems'
import { NODE_BUDGET } from '../src/core/solver'
import { WHEEL, TIERS } from '../src/growth'
import { catalogs } from '../src/levels'
import { Flags, GameMode } from '../src/contracts'

const digest = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')
const file = 'dist/index.html'
const html = readFileSync(file, 'utf8')
const sha = digest(file)
assert.equal(digest('offline/Moon-Marbles.html'), sha)
assert.deepEqual(readdirSync('dist'), ['index.html'])
assert.doesNotMatch(html, /https?:[/][/]|[\w-]+@[\w-]+\.com|[/]Users[/]|\bAKIA[A-Z0-9]{16}\b/)
const artwork = readdirSync('src/art').filter((f) => /\.(png|webp)$/.test(f))
for (const path of artwork) assert.ok(html.includes(readFileSync('src/art/' + path).toString('base64')), path)
const tracks = readdirSync('src/audio').filter((f) => f.endsWith('.mp3'))
for (const path of tracks)
  assert.ok(html.includes(readFileSync('src/audio/' + path).toString('base64')), path)
for (const row of readFileSync('src/art/sources.sha256', 'utf8').trim().split('\n')) {
  const [expected, name] = row.split('  ')
  assert.equal(digest(name), expected)
}
const reports: Record<string, number> = {}
for (const part of ['activities/results', 'play/results', 'lab/results', 'views', 'variants/results']) {
  const r = JSON.parse(readFileSync('output/playwright/' + part + '.json', 'utf8'))
  assert.equal(r.buildSha256, sha, part + ' build changed')
  assert.deepEqual(r.errors ?? r.issues ?? [], [])
  assert.deepEqual(r.failures ?? [], [])
  assert.notEqual(r.ok, false)
  reports[part] = (r.screens ?? r.checks).length
  if (part === 'views')
    for (const screen of r.screens) {
      const image = 'output/playwright/' + screen.width + 'x' + screen.height + '/' + screen.name + '.jpg'
      assert.ok(existsSync(image) && statSync(image).size > 5000, image)
      assert.deepEqual(screen.failures, [])
      if (screen.tubes > 0) assert.ok(screen.minHit >= 36.8)
    }
}
assert.equal(reports.views, 84)
assert.equal(reports['variants/results'], 9)
assert.ok(reports['activities/results'] >= 36 && reports['lab/results'] >= 6 && reports['play/results'] >= 14)
const logic = readFileSync('output/checks/logic.log', 'utf8')
assert.match(logic, /# fail 0\n/)
assert.match(logic, /# skipped 0\n/)
assert.match(logic, /ok \d+ - Full offline catalog replay/)
assert.match(logic, /ok \d+ - Canvas flight/)
const audio = JSON.parse(readFileSync('output/checks/audio.log', 'utf8'))
assert.deepEqual(audio.errors, [])
assert.equal(audio.piano.duration, 140)
assert.equal(audio.spoken.length, 5)
assert.equal(audio.initial.decoded.length, 6)
assert.equal(audio.final, 0)
assert.deepEqual(
  Object.values(catalog).map((list) => list.length),
  [16, 20, 37, 3],
)
assert.deepEqual(
  [GameMode.Normal, GameMode.Specified, GameMode.DailyChallenge, GameMode.SpecialWater],
  [1, 2, 3, 4],
)
assert.deepEqual(
  [Flags.Question, Flags.Vine, Flags.Curtain, Flags.Frozen, Flags.Cookie, Flags.LimitOut, Flags.Magnet],
  [1, 2, 4, 8, 16, 32, 64],
)
assert.deepEqual(catalogs, { main: 15099, tall: 2596, daily: 840, volume: 420 })
assert.equal(NODE_BUDGET, 200000)
assert.deepEqual(BehavioralFeedbackRules, { start_step: 8, completion_rate: 0.7, interval_steps: 3 })
assert.equal(AddTubeConfig.trigger_interval, 300)
assert.equal(AddTubeConfig.day_trigger_limit, 1)
assert.deepEqual(IadsConfigV2, {
  win_count: 5,
  show_gap_s: 60,
  rv_offtime: 60,
  win_gap: 0,
  show_beforenext: true,
  game_new: true,
  game_replay: true,
})
assert.deepEqual(
  WHEEL.map((item) => item.weight),
  [23, 8, 1, 17.5, 15, 17.5, 9, 9],
)
assert.equal(TIERS.length, 6)
for (const tier of TIERS)
  assert.equal(
    tier.counts.reduce((a, b) => a + b, 0),
    49,
  )
const spec = readFileSync('ball_sort_dev_spec.md', 'utf8')
const design = readFileSync('ball_sort_design_spec.md', 'utf8')
for (const entry of palette.slice(1)) {
  const row = spec.split('\n').find((s) => s.includes(entry.key))!
  for (const item of [entry.color, entry.highlight, entry.rim, entry.glyph]) {
    assert.ok(row.includes(item))
    assert.ok(design.includes(item))
  }
}
console.log(
  JSON.stringify(
    {
      status: 'PASS',
      sha256: sha,
      bytes: statSync(file).size,
      images: artwork.length,
      recordings: tracks.length,
      reports,
      tests: logic.match(/# pass (\d+)/)?.[1],
      solverBudget: NODE_BUDGET,
      catalogs,
      skins: Object.values(catalog).map((l) => l.length),
      feedback: BehavioralFeedbackRules,
      ads: IadsConfigV2,
      tiers: TIERS.map((t) => t.id),
      verifiedPalette: palette.slice(1).map((p) => p.color),
    },
    null,
    2,
  ),
)
