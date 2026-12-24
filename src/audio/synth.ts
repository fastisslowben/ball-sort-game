// All time values in this score are milliseconds, pitches in Hz.
export const rates = {
  pipe_clk: 15,
  ball: 60,
  btnclk: 120,
  undo: 301,
  add_pipe: 615,
  pipe_success: 1214,
  success: 1396,
  collect_coin: 1100,
  vine: 964,
  curtain_open: 420,
  ice_crack: 300,
  water_splash: 720,
  limit_vine_break: 340,
  invalid_bump: 160,
  magnet: 580,
} as const
export type Cue = keyof typeof rates
export const sampleRate = 44100

/** A local, repeatable score of damped modes, chirps, and filtered noise. */
export function synth(name: Cue): Float32Array<ArrayBuffer> {
  const ms = rates[name]
  const out = new Float32Array(Math.round((ms * sampleRate) / 1000))
  let seed = 2187
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  function note(
    start: number,
    length: number,
    hz: number,
    volume = 1,
    target = hz,
    decay = 5,
    attackMs = (48 / sampleRate) * 1000,
  ) {
    const first = Math.round((start * sampleRate) / 1000)
    const count = Math.min(out.length - first, Math.round((length * sampleRate) / 1000))
    const attackSamples = Math.max(1, Math.round((attackMs * sampleRate) / 1000))
    const releaseSamples = Math.min(200, Math.max(1, Math.floor(count * 0.45)))
    // Cascaded 2nd-order low-pass filter keeps noise textures warm and hiss-free.
    let lp1 = 0
    let lp2 = 0
    const alpha = 0.14
    for (let i = 0; i < count; i++) {
      const u = i / count
      const attack = i < attackSamples ? 0.5 - 0.5 * Math.cos((Math.PI * i) / attackSamples) : 1
      const rem = count - i - 1
      const release = rem < releaseSamples ? 0.5 - 0.5 * Math.cos((Math.PI * rem) / releaseSamples) : 1
      const phase = ((2 * Math.PI * i) / sampleRate) * (hz + 0.5 * (target - hz) * u)
      let wave: number
      if (hz) {
        wave = Math.sin(phase)
      } else {
        const white = 2 * random() - 1
        lp1 += alpha * (white - lp1)
        lp2 += alpha * (lp1 - lp2)
        wave = lp2 * 2.2
      }
      out[first + i] += wave * volume * attack * release * Math.exp(-u * decay)
    }
  }
  const bell = (start: number, hz: number, length: number, volume = 1) => {
    note(start, length, hz, volume)
    note(start, length * 0.81, hz * 2.006, volume * 0.33)
    note(start, length * 0.42, hz * 3.76, volume * 0.17)
  }
  switch (name) {
    case 'pipe_clk':
      note(0, ms, 1080, 1, 740, 3.2, 2)
      note(0, 11, 1980, 0.34, 1460, 4.5, 2)
      break
    case 'ball':
      bell(0, 932.33, ms)
      note(0, 21, 467, 0.36, 305)
      break
    case 'btnclk':
      note(0, 78, 420, 1, 165)
      note(18, 102, 628, 0.44, 592)
      break
    case 'undo':
      note(0, ms, 940, 0.7, 265, 1.7)
      note(44, 257, 720, 0.53, 210, 2)
      break
    case 'add_pipe':
      bell(0, 587.33, 410)
      bell(117, 880, 498, 0.84)
      break
    case 'pipe_success':
      ;[392, 493.88, 587.33, 880].forEach((hz, i) => bell(i * 51, hz, ms - i * 51, 1 - i * 0.1))
      break
    case 'success':
      ;[293.66, 392, 493.88, 587.33, 783.99, 987.77, 1174.66].forEach((hz, i) =>
        bell(i * 87, hz, ms - i * 87, 1 - i * 0.07),
      )
      bell(522, 392, 874, 1.1)
      break
    case 'collect_coin':
      ;[784, 987.77, 1174.66, 1567.98].forEach((hz, i) => bell(i * 99, hz, ms - i * 99))
      break
    case 'vine':
    case 'limit_vine_break':
      for (let i = 0; i < (name === 'vine' ? 14 : 5); i++) {
        const at = i * 57 + random() * 20
        note(at, 151, 0, 0.65)
        note(at, 48, 180 + random() * 380, 0.46, 110)
      }
      break
    case 'curtain_open':
      for (let i = 0; i < 9; i++) {
        note(i * 29, 184, 0, 0.32)
        note(i * 29, 184, 260 + i * 63, 0.14, 540 + i * 69)
      }
      break
    case 'ice_crack':
      for (let i = 0; i < 12; i++) {
        note(i * 13, 47, 0, 0.42)
        bell(i * 13, 870 + random() * 1590, 157, 0.42)
      }
      break
    case 'water_splash':
      note(0, ms, 0, 0.55)
      for (let i = 0; i < 13; i++) {
        const hz = 163 + random() * 361
        note(i * 42, 140, hz, 0.46, hz * 2.6, 3)
      }
      break
    case 'invalid_bump':
      note(0, ms, 218, 1, 111)
      note(45, 115, 170, 0.58, 98)
      break
    case 'magnet':
      note(0, ms, 128, 0.65, 392, 0.9)
      note(0, ms, 135, 0.55, 396, 1)
      note(220, 360, 350, 0.39, 785, 1.2)
      break
  }
  let peak = 0
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]))
  const level = (name === 'success' ? 0.59 : name === 'pipe_success' ? 0.44 : 0.32) / peak
  for (let i = 0; i < out.length; i++) out[i] *= level
  return out
}

export class PitchLadder {
  pitch = 1
  private previous = -Infinity
  private step = 0
  land(nowMs: number) {
    this.step = nowMs - this.previous <= 1500 ? Math.min(7, this.step + 1) : 0
    this.previous = nowMs
    this.pitch = 1 + this.step * 0.045
    return this.pitch
  }
}

export const haptics: Record<string, number[]> = {
  SelectTube: [8],
  CancelMove: [6],
  MoveLand: [10],
  TubeComplete: [18, 24, 12],
  LevelWin: [20, 35, 35],
  InvalidLock: [15, 20, 15],
}
