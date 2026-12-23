// A browser-level audio check. No server, simulated timers or mock codecs.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { build } from 'vite'

const bundle = await build({
  configFile: false,
  logLevel: 'error',
  build: {
    lib: { entry: 'src/audio.ts', name: 'Mixer', formats: ['iife'] },
    write: false,
    target: 'es2022',
  },
})
const source = bundle[0].output[0].code
assert.equal(source.match(/data:audio\/mpeg;base64,/g)?.length, 6)
const browser = await chromium.launch(process.env.PW_CHANNEL === 'bundled' ? {} : { channel: 'chrome' })
try {
  const page = await browser.newPage({ offline: true })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => errors.push(r.url().slice(0, 100)))
  await page.setContent('<button>Unlock</button>')
  await page.addScriptTag({ content: source })
  await page.evaluate(() => {
    // Tap the digital output and observe Web Audio's source scheduling. The
    // original calls still render all samples to the browser's real graph.
    const connect = AudioNode.prototype.connect
    AudioNode.prototype.connect = function (target, ...args) {
      if (target === this.context.destination) {
        window.meter = this.context.createAnalyser()
        connect.call(this, window.meter)
      }
      return connect.call(this, target, ...args)
    }
    window.clips = []
    window.nodes = new Map()
    const start = AudioBufferSourceNode.prototype.start
    const stop = AudioBufferSourceNode.prototype.stop
    AudioBufferSourceNode.prototype.start = function (time, ...args) {
      const clip = {
        start: time || this.context.currentTime,
        duration: this.buffer.duration,
        rate: this.playbackRate.value,
        loop: this.loop,
        channels: this.buffer.numberOfChannels,
      }
      window.clips.push(clip)
      window.nodes.set(this, clip)
      return start.call(this, time, ...args)
    }
    AudioBufferSourceNode.prototype.stop = function (time) {
      window.nodes.get(this).stop = time || this.context.currentTime
      return stop.call(this, time)
    }
    window.sound = new window.Mixer.Sound()
    document.querySelector('button').onpointerdown = () => sound.unlock()
  })
  await page.click('button')
  await page.waitForFunction(() => sound.debug().decoded.length + sound.debug().failed.length === 6, null, {
    timeout: 8000,
  })
  await page.waitForTimeout(700)
  const result = await page.evaluate(async () => {
    const wait = (ms) => new Promise((done) => setTimeout(done, ms))
    const level = () => {
      const wave = new Float32Array(meter.fftSize)
      meter.getFloatTimeDomainData(wave)
      return Math.max(...wave.map(Math.abs))
    }
    const initial = sound.debug()
    const musicPeak = level()
    const piano = clips[0]
    sound.duck(true)
    await wait(90)
    const duck = sound.debug().musicGain
    sound.pause(true)
    sound.praise(1)
    sound.play('ball')
    await wait(90)
    const paused = sound.debug()
    sound.pause(false)
    sound.duck(false)
    sound.configure({ sound: true, music: false, vibration: false })
    await wait(150)
    const silent = level()
    for (let i = 0; i < 4; i++) {
      sound.play('ball')
      sound.play('ball')
      await wait(49)
    }
    const played = clips.slice(1)
    const voiceStart = clips.length
    sound.praise(1)
    await wait(130)
    const voicePeak = level()
    for (let n = 2; n <= 5; n++) {
      sound.praise(n)
      await wait(115)
    }
    const spoken = clips.slice(voiceStart)
    sound.configure({ sound: false, music: false, vibration: false })
    sound.play('btnclk')
    sound.praise(6)
    sound.vibrate('LevelWin')
    await wait(100)
    const muted = { peak: level(), count: clips.length, debug: sound.debug() }
    sound.configure({ sound: true, music: false, vibration: false })
    sound.praise(1)
    await wait(55)
    sound.praise(2)
    sound.praise(3)
    sound.pause(true)
    await wait(80)
    sound.pause(false)
    await wait(100)
    const afterResume = level()
    for (let n = 0; n < 20; n++) sound.play('pipe_success')
    const busy = sound.debug().active
    await wait(1360)
    return {
      initial,
      musicPeak,
      piano,
      duck,
      paused,
      silent,
      played,
      voicePeak,
      spoken,
      muted,
      afterResume,
      busy,
      final: sound.debug().active,
    }
  })
  console.log(JSON.stringify({ browser: browser.version(), errors, ...result }, null, 2))
  assert.deepEqual(errors, [])
  assert.deepEqual(result.initial.failed, [])
  assert.equal(result.initial.state, 'running')
  assert.equal(result.piano.channels, 1)
  assert.equal(result.piano.loop, true)
  assert.ok(Math.abs(result.piano.duration - 140) < 0.001)
  assert.ok(result.musicPeak > 0.0001)
  assert.ok(Math.abs(result.initial.musicGain - 0.32) < 0.001)
  assert.ok(Math.abs(result.duck - 0.09) < 0.001)
  assert.equal(result.paused.state, 'suspended')
  assert.equal(result.paused.events.length, 0)
  assert.equal(result.silent, 0)
  assert.equal(result.played.length, 4)
  for (const [i, hit] of result.played.entries()) assert.ok(Math.abs(hit.rate - (1 + 0.045 * i)) < 0.001)
  assert.ok(result.voicePeak > 0.001)
  assert.equal(result.spoken.length, 5)
  for (const [i, phrase] of result.spoken.entries()) {
    assert.equal(phrase.channels, 1)
    if (i > 0) assert.ok(phrase.start >= result.spoken[i - 1].stop)
  }
  assert.equal(result.muted.peak, 0)
  assert.equal(result.muted.count, 10)
  assert.equal(result.muted.debug.events.length, 9)
  assert.equal(result.afterResume, 0)
  assert.equal(result.busy, 12)
  assert.equal(result.final, 0)
} finally {
  await browser.close()
}
