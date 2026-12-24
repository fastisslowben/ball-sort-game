import good from './audio/01_good.mp3?inline'
import amazing from './audio/03_amazing.mp3?inline'
import excellent from './audio/04_excellent.mp3?inline'
import unbelievable from './audio/05_unbelievable.mp3?inline'
import perfect from './audio/06_perfect.mp3?inline'
import piano from './audio/piano.mp3?inline'
import { haptics, PitchLadder, rates, sampleRate, synth, type Cue } from './audio/synth'

const lines = ['Good', 'Amazing', 'Excellent', 'Unbelievable', 'Perfect']
const recordings = [good, amazing, excellent, unbelievable, perfect]
const clicks: Cue[] = ['pipe_clk', 'ball', 'btnclk', 'undo', 'invalid_bump']
const alias: Record<string, string> = {
  curtaincomplete: 'curtain_open',
  water_blob_splash_light_01: 'water_splash',
  limited_tube_vine_ceng_low_04: 'limit_vine_break',
  limited_tube_plant_break_pa_crisp_04: 'limit_vine_break',
}
type Options = { sound: boolean; music: boolean; vibration: boolean; timings?: Record<string, boolean> }
type Channel = { gain: GainNode; source?: AudioBufferSourceNode; priority: number; start: number }
type Event = { name: string; at: number; pitch: number; volume: number }

function ramp(gain: AudioParam, to: number, start: number, seconds: number) {
  const from = gain.value
  gain.cancelScheduledValues(start)
  gain.setValueAtTime(from, start)
  gain.linearRampToValueAtTime(to, start + seconds)
}

/** One context and one music loop for the lifetime of the app. */
export class Sound {
  private ctx?: AudioContext
  private musicBus?: GainNode
  private output?: GainNode
  private channels: Channel[] = []
  private voice?: Channel
  private fading?: Channel
  private retiring = new Set<{ source: AudioBufferSourceNode; gain: GainNode }>()
  private voiceTicket = 0
  private voiceFreeAt = 0
  private last = new Map<string, number>()
  private ladder = new PitchLadder()
  private buffers = new Map<string, AudioBuffer>()
  private loading = new Map<string, Promise<AudioBuffer | undefined>>()
  private failed: string[] = []
  private events: Event[] = []
  private paused = false
  private ducked = false
  private options: Options = { sound: true, music: true, vibration: true }
  private playingMusic = false

  // Call within the user gesture. Mobile browsers can suspend a context again.
  unlock() {
    if (this.paused) return
    if (!this.ctx) {
      if (typeof AudioContext === 'undefined') return
      try {
        this.ctx = new AudioContext({ latencyHint: 'balanced' })
      } catch {
        return
      }
      const ctx = this.ctx
      const out = (this.output = ctx.createGain())
      // Reserve headroom when two or more milestone chords hit on one frame.
      const limiter = ctx.createDynamicsCompressor()
      limiter.threshold.value = -5
      limiter.ratio.value = 16
      limiter.knee.value = 5
      limiter.attack.value = 0.001
      limiter.release.value = 0.12
      out.connect(limiter).connect(ctx.destination)
      this.musicBus = ctx.createGain()
      this.musicBus.gain.value = 0
      this.musicBus.connect(out)
      this.channels = Array.from({ length: 8 }, () => this.channel())
      for (const cue of clicks.slice(0, 3)) this.effect(cue)
      recordings.forEach((data, index) => this.decode(lines[index], data))
      // Spread longer synthesis jobs across idle turns to keep pointerdown short.
      const warm = Object.keys(rates) as Cue[]
      const next = () => {
        const cue = warm.shift()
        if (cue) {
          this.effect(cue)
          setTimeout(next, 20)
        }
      }
      setTimeout(next, 20)
      setTimeout(() => this.music(), 0)
    }
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {})
  }

  private channel(): Channel {
    const gain = this.ctx!.createGain()
    gain.connect(this.output!)
    return { gain, start: 0, priority: 0 }
  }

  private decode(name: string, data: string) {
    const task = (async () => {
      try {
        // Decode the embedded bytes directly. No fetch, even under file://.
        const encoded = data.slice(data.indexOf(',') + 1)
        const raw = atob(encoded)
        const bytes = new Uint8Array(raw.length)
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
        const clip = await this.ctx!.decodeAudioData(bytes.buffer)
        this.buffers.set(name, clip)
        return clip
      } catch {
        this.failed.push(name)
      }
    })()
    this.loading.set(name, task)
    return task
  }

  private effect(name: Cue) {
    let data = this.buffers.get(name)
    if (!data) {
      const samples = synth(name)
      data = this.ctx!.createBuffer(1, samples.length, sampleRate)
      data.copyToChannel(samples, 0)
      this.buffers.set(name, data)
    }
    return data
  }

  private async music() {
    const ctx = this.ctx
    if (!ctx || !this.options.music || this.playingMusic) return
    this.playingMusic = true
    const clip = await this.decode('piano', piano)
    const source = ctx.createBufferSource()
    // Keep a quiet tonal loop available even on a device without an MP3 decoder.
    source.buffer = clip ?? this.effect('pipe_success')
    source.playbackRate.value = clip ? 1 : 0.4
    source.loop = true
    source.loopEnd = Math.min(140, source.buffer.duration)
    source.connect(this.musicBus!)
    source.start()
    this.updateMusic()
  }

  private updateMusic() {
    if (!this.musicBus || !this.ctx) return
    const gain = this.options.music ? (this.ducked ? 0.09 : 0.32) : 0
    ramp(this.musicBus.gain, gain, this.ctx.currentTime, gain === 0.32 ? 0.6 : 0.04)
  }

  private record(name: string, pitch = 1, volume = 1) {
    if (this.events.length === 64) this.events.shift()
    this.events.push({ name, at: performance.now(), pitch, volume })
  }

  play(name: string, pitch?: number, volume = 1, logicalTime = performance.now()) {
    const ctx = this.ctx
    if (!ctx || this.paused || !this.options.sound) return
    const cue = (alias[name] ?? name) as Cue
    if (!Object.hasOwn(rates, cue)) return
    // Compare scheduled impact times so 45 ms volleys never collapse on adjacent 60 Hz frames.
    const now = logicalTime
    const priority = clicks.includes(cue) ? 0 : 1
    if (!priority && now - (this.last.get(cue) ?? -Infinity) < 35) return
    let lane = this.channels.find((c) => !c.source)
    if (!lane && priority) {
      lane = this.channels.filter((c) => c.priority < priority).sort((a, b) => a.start - b.start)[0]
    }
    if (!lane && this.channels.length < 12) {
      lane = this.channel()
      this.channels.push(lane)
    }
    if (!lane) return
    this.last.set(cue, now)
    const rate = pitch ?? (cue === 'ball' ? this.ladder.land(now) : 1)
    const level = Math.max(0, Math.min(volume, 1))
    const audioNow = ctx.currentTime
    if (lane.source) {
      // Ramp the preempted cue to zero over 5 ms on its own GainNode to avoid DC-step clicks.
      const oldSource = lane.source
      const oldGain = lane.gain
      const entry = { source: oldSource, gain: oldGain }
      this.retiring.add(entry)
      ramp(oldGain.gain, 0, audioNow, 0.005)
      oldSource.onended = () => {
        this.retiring.delete(entry)
        oldSource.disconnect()
        oldGain.disconnect()
      }
      try {
        oldSource.stop(audioNow + 0.005)
      } catch {
        this.retiring.delete(entry)
        oldSource.disconnect()
        oldGain.disconnect()
      }
      const freshGain = ctx.createGain()
      freshGain.connect(this.output!)
      lane.gain = freshGain
    }
    const source = ctx.createBufferSource()
    source.buffer = this.effect(cue)
    source.playbackRate.value = rate
    lane.priority = priority
    lane.start = now
    lane.source = source
    lane.gain.gain.cancelScheduledValues(audioNow)
    lane.gain.gain.setValueAtTime(level, audioNow)
    source.connect(lane.gain)
    source.onended = () => {
      source.disconnect()
      if (lane.source === source) lane.source = undefined
    }
    source.start()
    this.record(cue, rate, level)
  }

  praise(combo: number) {
    if (!this.ctx || !this.options.sound || this.paused || combo < 1) return
    const index = Math.min(5, Math.trunc(combo)) - 1
    const name = lines[index]
    const ticket = ++this.voiceTicket
    const speak = (clip?: AudioBuffer) => {
      if (ticket !== this.voiceTicket) return
      if (!clip) {
        this.play('pipe_success', 1 + index * 0.05, 0.52)
        return
      }
      const ctx = this.ctx!
      const now = ctx.currentTime
      this.stopVoice(0.04)
      const line = this.channel()
      const source = ctx.createBufferSource()
      line.source = source
      line.start = Math.max(now, this.voiceFreeAt)
      this.voice = line
      source.buffer = clip
      line.gain.gain.value = 0.9
      source.connect(line.gain)
      source.onended = () => {
        line.gain.disconnect()
        source.disconnect()
        if (this.voice === line) this.voice = undefined
        if (this.fading === line) this.fading = undefined
      }
      source.start(line.start)
      this.record(name, 1, 0.9)
    }
    const ready = this.buffers.get(name)
    if (ready) speak(ready)
    else void this.loading.get(name)?.then(speak)
  }

  private stopVoice(fade: number) {
    const line = this.voice
    if (!line?.source) return
    const now = this.ctx!.currentTime
    // A replacement queued inside a previous fade is cancelled before it sounds.
    if (now >= line.start) {
      this.fading = line
      this.voiceFreeAt = now + fade
      ramp(line.gain.gain, 0, now, fade)
      line.source.stop(this.voiceFreeAt)
    } else {
      line.source.stop()
    }
    this.voice = undefined
  }

  private silenceCues() {
    this.voiceTicket++
    this.fading?.source?.stop()
    this.fading = undefined
    this.stopVoice(0)
    this.voiceFreeAt = 0
    for (const item of this.retiring) {
      try {
        item.source.stop()
      } catch {
        /* Already stopped */
      }
      item.source.disconnect()
      item.gain.disconnect()
    }
    this.retiring.clear()
    for (const lane of this.channels) {
      try {
        lane.source?.stop()
      } catch {
        /* Already stopped */
      }
      lane.source = undefined
    }
    this.last.clear()
  }

  configure({ sound, music, vibration, timings }: Options) {
    const prev = this.options
    this.options = { sound, music, vibration, timings }
    if (prev.sound && !sound) this.silenceCues()
    if (prev.music !== music) {
      void this.music()
      this.updateMusic()
    }
    if (prev.vibration && !vibration) this.motor([0])
  }

  pause(paused: boolean) {
    if (paused === this.paused) return
    this.paused = paused
    if (paused) {
      this.silenceCues()
      if (this.options.vibration) this.motor([0])
    }
    if (!this.ctx || !this.output) return
    this.output.gain.value = paused ? 0 : 1
    const action = paused ? this.ctx.suspend() : this.ctx.resume()
    void action.catch(() => {})
  }

  duck(on: boolean) {
    if (this.ducked === on) return
    this.ducked = on
    this.updateMusic()
  }

  private motor(pattern: number[]) {
    try {
      if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(pattern)
    } catch {
      /* Unsupported device */
    }
  }

  vibrate(key: string) {
    if (this.paused || !this.options.vibration || !Object.hasOwn(haptics, key)) return
    if (!(this.options.timings?.[key] ?? (key !== 'CancelMove' && key !== 'MoveLand'))) return
    this.motor(haptics[key])
    this.record(key)
  }

  debug() {
    return {
      ...this.options,
      state: this.ctx?.state ?? 'locked',
      paused: this.paused,
      ducked: this.ducked,
      decoded: [...this.loading.keys()].filter((k) => this.buffers.has(k)),
      failed: [...this.failed],
      musicGain: this.paused ? 0 : (this.musicBus?.gain.value ?? 0),
      active: this.channels.filter((c) => c.source).length,
      voices: this.voice ? 1 : 0,
      pitch: this.ladder.pitch,
      events: this.events.slice(),
    }
  }
}
