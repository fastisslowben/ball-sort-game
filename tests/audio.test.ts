import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { synth, haptics, PitchLadder, rates, sampleRate, type Cue } from '../src/audio/synth'

test('14 operation and milestone cues plus magnet are distinct, bounded 44.1 kHz mono samples', () => {
  const signatures = new Set<string>()
  assert.equal(sampleRate, 44100)
  for (const cue of Object.keys(rates) as Cue[]) {
    const data = synth(cue)
    assert.equal(data.length, Math.round(rates[cue] * 44.1))
    let peak = 0
    let energy = 0
    for (const value of data) {
      peak = Math.max(peak, Math.abs(value))
      energy += value ** 2
    }
    assert.ok(peak > 0.3 && peak < 0.6 && energy > 1, cue)
    assert.equal(Math.abs(data[0]), 0)
    assert.equal(Math.abs(data[data.length - 1]), 0)
    signatures.add(energy.toFixed(3))
  }
  assert.equal(signatures.size, 15)
  assert.deepEqual(
    [rates.pipe_clk, rates.ball, rates.btnclk, rates.undo, rates.add_pipe, rates.pipe_success, rates.success],
    [15, 60, 120, 301, 615, 1214, 1396],
  )
})

test('landings climb by .045 every 45 ms up to 1.315, reset strictly after 1.5 s', () => {
  const ladder = new PitchLadder()
  for (let i = 0; i <= 10; i++) assert.equal(ladder.land(i * 45), 1 + Math.min(i, 7) * 0.045)
  assert.equal(ladder.land(450 + 1500), 1.315)
  assert.equal(ladder.land(450 + 1500 + 1501), 1)
})

test('six haptic patterns in ms', () => {
  assert.deepEqual(haptics, {
    SelectTube: [8],
    CancelMove: [6],
    MoveLand: [10],
    TubeComplete: [18, 24, 12],
    LevelWin: [20, 35, 35],
    InvalidLock: [15, 20, 15],
  })
})

test('embedded recordings have 48 kHz mono MPEG frames and no ID3 tags', () => {
  for (const clip of ['01_good', '03_amazing', '04_excellent', '05_unbelievable', '06_perfect', 'piano']) {
    const data = readFileSync(new URL('../src/audio/' + clip + '.mp3', import.meta.url))
    assert.equal(data.readUInt16BE(0) & 0xfffe, 0xfffa)
    assert.equal((data[2] >> 2) & 3, 1)
    assert.equal(data[3] >> 6, 3)
    assert.ok(!data.includes('ID3'))
    assert.ok(data.length > (clip === 'piano' ? 1600000 : 5000))
  }
})

function hpEnergyRatio(samples: Float32Array, cutoffHz: number) {
  const rc = 1 / (2 * Math.PI * cutoffHz)
  const a = rc / (rc + 1 / sampleRate)
  let total = 0
  let high = 0
  let x1 = 0
  let y1 = 0
  let x2 = 0
  let y2 = 0
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i]
    total += x * x
    const h1 = a * (y1 + x - x1)
    x1 = x
    y1 = h1
    const h2 = a * (y2 + h1 - x2)
    x2 = h1
    y2 = h2
    high += h2 * h2
  }
  return high / (total + 1e-18)
}

test('pipe_clk has no broadband hiss and filtered noise cues stay smooth with zero clipping', () => {
  for (const cue of Object.keys(rates) as Cue[]) {
    const data = synth(cue)
    for (let i = 0; i < data.length; i++) assert.ok(Math.abs(data[i]) < 0.999, `${cue} clipped`)
  }
  assert.ok(hpEnergyRatio(synth('pipe_clk'), 4000) < 0.005, 'pipe_clk >4kHz energy too high')
  for (const cue of ['vine', 'limit_vine_break', 'curtain_open', 'ice_crack', 'water_splash'] as Cue[]) {
    assert.ok(hpEnergyRatio(synth(cue), 8000) < 0.02, `${cue} >8kHz energy too high`)
  }
})
