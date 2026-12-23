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
