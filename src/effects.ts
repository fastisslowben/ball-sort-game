import { art } from './art'
import { mouth, palette, type Box } from './layout'

export const clamp = (v: number) => Math.min(1, Math.max(0, v))
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export const sine = (t: number) => (1 - Math.cos(Math.PI * t)) / 2
export const back = (t: number) => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2
export const bezier = (a: number, b: number, c: number, t: number) => mix(mix(a, b, t), mix(b, c, t), t)

class Mote {
  birth = 0
  life = 0
  x = 0
  y = 0
  vx = 0
  vy = 0
  gravity = 0
  size = 0
  angle = 0
  spin = 0
  color = ''
  kind = ''
}

/** Cold allocation only once, then reuse expired cells before expanding. */
class Pool {
  cells: Mote[]
  constructor(
    initial: number,
    readonly limit: number,
  ) {
    this.cells = Array.from({ length: initial }, () => new Mote())
  }
  take(now: number) {
    let cell = this.cells.find((p) => !p.life || p.life + p.birth <= now)
    if (!cell && this.cells.length < this.limit) {
      cell = new Mote()
      this.cells.push(cell)
    }
    return cell
  }
  clear() {
    for (const p of this.cells) p.life = 0
  }
  debug() {
    return { live: this.cells.filter((p) => p.life).length, size: this.cells.length, limit: this.limit }
  }
}

const sparkColors = ['#ffed66', '#ff8192', '#33ffda', '#92b6ff', '#e7a8ff', '#fff6dc']
const words = ['Good!', 'Amazing!', 'Excellent!', 'Unbelievable!', 'Perfect!']
const wordColors = ['#8ffff6', '#ffdf4b', '#ffbaf7', '#b7eeff', '#ffcf20']

export class Effects {
  readonly confetti = new Pool(96, 240)
  readonly spark = new Pool(64, 160)
  readonly stars = new Pool(12, 24)
  readonly praise = new Pool(4, 8)
  private lastImpact = -Infinity
  private lastWin = -Infinity
  private lastTiming: { land: number; contact: number; frame: number; effect: string } | null = null
  clear() {
    this.confetti.clear()
    this.spark.clear()
    this.stars.clear()
    this.praise.clear()
    this.lastImpact = this.lastWin = -Infinity
    this.lastTiming = null
  }
  debug() {
    return {
      confetti: this.confetti.debug(),
      spark: this.spark.debug(),
      stars: this.stars.debug(),
      praise: this.praise.debug(),
      timing: this.lastTiming,
    }
  }
  shake(now: number) {
    const impact = now - this.lastImpact,
      win = now - this.lastWin
    if (win >= 0 && win < 165) return [3, -2.4, 1.8, -1.2, 0.5][Math.floor(win / 33)]
    if (impact >= 0 && impact < 100) return [2, -1, 0.4, 0][Math.floor(impact / 33)]
    return 0
  }
  burst(time: number, x: number, y: number, d: number, n: number, life: number, kind: string, color = '') {
    const paper = kind === 'paper' || kind === 'ribbon'
    const confetti = paper ? this.confetti : this.spark
    for (let i = 0; i < n; i++) {
      const p = confetti.take(time)
      if (!p) break
      const angle =
        (Math.random() - 0.5) *
        (kind === 'paper' ? (70 * Math.PI) / 180 : kind === 'star' ? Math.PI * 0.95 : Math.PI * 2)
      const speed = (kind === 'star' ? 3.2 : paper ? 3 + Math.random() * 5.4 : 1 + Math.random() * 3) * d
      p.birth = time
      p.life = life
      p.x = x
      p.y = y
      p.vx = Math.sin(angle) * speed
      p.vy = -Math.cos(angle) * speed
      p.size = (0.075 + Math.random() * 0.15) * d
      p.angle = angle
      p.spin = Math.random() * 16 - 8
      p.kind = kind
      p.gravity = (kind === 'star' ? 4.5 : kind === 'ember' ? 0 : paper ? 18 : 8) * d
      p.color = color || sparkColors[i % sparkColors.length]
      if (kind === 'ember') p.vy = -Math.abs(p.vy)
      if (kind === 'ribbon') {
        p.vx = Math.abs(p.vx) * (x === 0 ? 1 : -1)
        p.vy = -Math.abs(p.vy) - 4 * d
      }
    }
  }
  complete(box: Box, effect: string, color: number, combo: number, land: number, time: number, now: number) {
    this.lastTiming = { effect, land, contact: time, frame: now }
    const x = box.x,
      y = mouth(box),
      d = box.d
    if (effect === 'EFFECT_none') this.burst(time, x, y, d / 1.02, 18, 650, 'star', palette[color].rim)
    else if (effect === 'EFFECT_candle') this.burst(time, x, y - d, d, 14, 800, 'ember', '#ffde63')
    else {
      this.burst(time, x, y, d, 24, 900, 'paper')
      this.burst(time, x, y, d, 10, 900, 'star', '#fff8ce')
    }
    this.lastImpact = time
    for (let i = 0; i < 3; i++) {
      const p = this.stars.take(time)
      if (!p) break
      p.birth = time + 60 + 50 * i
      p.life = 400
      p.x = x
      p.y = y
      p.size = Math.min(36, Math.max(18, d * 0.8))
      p.angle = 140 + 24 * (i - 1)
    }
    if (combo > 0) {
      // Retire the old banner before the replacement becomes legible.
      for (const p of this.praise.cells) if (p.life) p.life = Math.min(p.life, time + 80 - p.birth)
      const p = this.praise.take(time)
      if (p) {
        p.birth = time
        p.life = 900
        p.size = Math.min(4, combo - 1)
      }
    }
  }
  win(now: number, w: number, h: number) {
    this.lastWin = now
    for (const x of [0, w]) this.burst(now, x, h * 0.71, h * 0.078, 80, 1600, 'ribbon')
  }
  draw(c: CanvasRenderingContext2D, now: number, w: number, h: number, y: number, sx: number, sy: number) {
    c.save()
    for (const pool of [this.confetti, this.spark]) {
      for (const p of pool.cells) {
        if (!p.life || now < p.birth) continue
        const t = (now - p.birth) / p.life
        if (t >= 1) {
          p.life = 0
          continue
        }
        const age = (now - p.birth) / 1000
        const r = p.size * (1 - 0.62 * t) * 0.5
        c.save()
        c.globalAlpha = clamp((1 - t) * 3)
        c.translate(p.x + p.vx * age, p.y + p.vy * age + 0.5 * p.gravity * age * age)
        c.rotate(p.angle + p.spin * age)
        c.fillStyle = p.color
        if (p.kind === 'paper' || p.kind === 'ribbon') {
          c.scale(0.65 * Math.cos(age * 16), 1.3)
          c.fillRect(-r, -r, 2 * r, 2 * r)
        } else if (p.kind === 'star' || p.kind === 'ember') {
          c.beginPath()
          c.moveTo(0, -2 * r)
          c.lineTo(0.4 * r, -0.4 * r)
          c.lineTo(1.6 * r, 0)
          c.lineTo(0.4 * r, 0.4 * r)
          c.lineTo(0, 2 * r)
          c.lineTo(-0.4 * r, 0.4 * r)
          c.lineTo(-1.6 * r, 0)
          c.lineTo(-0.4 * r, -0.4 * r)
          c.closePath()
          c.fill()
        } else {
          c.beginPath()
          c.ellipse(0, 0, r, p.kind === 'leaf' ? 0.36 * r : r, 0, 0, 2 * Math.PI)
          c.fill()
        }
        c.restore()
      }
    }
    for (const p of this.stars.cells) {
      if (!p.life || now < p.birth) continue
      const t = (now - p.birth) / p.life
      if (t >= 1) {
        this.burst(p.birth + p.life, sx, sy, 18, 4, 180, 'star', '#ffeb9a')
        p.life = 0
        continue
      }
      const s = t ** 3,
        d = p.size * (0.8 + 0.28 * Math.sin(Math.PI * t))
      c.save()
      c.translate(
        bezier(p.x, clamp((p.x + (p.x > w / 2 ? -1 : 1) * p.angle) / w) * w, sx, s),
        bezier(p.y, p.y * 0.36, sy, s),
      )
      c.rotate(5.5 * t)
      c.drawImage(art('star'), -d / 2, -d / 2, d, d)
      c.restore()
    }
    for (const p of this.praise.cells) {
      if (!p.life || now < p.birth) continue
      const t = now - p.birth
      if (t >= p.life) {
        p.life = 0
        continue
      }
      const index = p.size
      const scale = t < 160 ? 0.3 + 0.88 * back(t / 160) : t < 240 ? 1.18 - 0.18 * sine((t - 160) / 80) : 1
      const end = clamp((t - 660) / 240)
      c.save()
      c.globalAlpha = clamp(t / 160) * (1 - end * end) * clamp((p.life - t) / 80)
      c.translate(w / 2, Math.min(h * 0.28, y) - 36 * end * end)
      c.rotate(-0.08 + Math.sin(t / 110) * 0.035)
      c.font =
        'italic 1000 ' +
        Math.min(52, Math.max(25, Math.min(w, h) * (0.074 + 0.004 * index))) +
        'px Satisfy, Trebuchet MS, system-ui, sans-serif'
      c.textBaseline = 'middle'
      c.textAlign = 'center'
      c.lineJoin = 'round'
      const label = words[index]
      const width = c.measureText(label).width
      const safeScale = Math.min(scale, (w * 0.72) / width)
      c.scale(safeScale, safeScale)
      c.lineWidth = 9
      c.strokeStyle = '#291352'
      c.strokeText(label, 0, 2)
      c.lineWidth = 4.6
      c.strokeStyle = '#ffffff'
      c.strokeText(label, 0, 0)
      const glow = c.createLinearGradient(-width / 2, -8, width / 2, 8)
      const spot = clamp((t - 200) / 420)
      glow.addColorStop(0, wordColors[index])
      glow.addColorStop(clamp(spot - 0.18), wordColors[index])
      glow.addColorStop(spot, '#ffffff')
      glow.addColorStop(clamp(spot + 0.18), wordColors[index])
      glow.addColorStop(1, wordColors[index])
      c.fillStyle = glow
      c.fillText(label, 0, 0)
      c.restore()
    }
    c.restore()
  }
}
