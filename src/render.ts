import { art } from './art'
import type { Ball, Board, RecordStep, Skins, Tube } from './contracts'
import { completed, canMove, run } from './core/board'
import { eligible } from './core/shuffle'
import { arcRatio, hitTest, layout, mouth, palette, raised, slotY, type Box } from './layout'
import { back, bezier, clamp, Effects, mix, sine } from './effects'
import { styleFor, defaultSkins } from './skins'

interface State {
  selected: number
  shuffle: boolean
  guide: number
  skins: Skins
  patterns: boolean
  water: boolean
}
interface Flight {
  ball: Ball
  from: number
  to: number
  sourceSlot: number
  destSlot: number
  start: number
  lift: number
  arc: number
  end: number
  portal: boolean
  landed: boolean
}
interface Full {
  tube: number
  land: number
  color: number
  combo: number
  popped: boolean
  cookie: boolean
  effect: string
}
const turn = Math.PI * 2
const stepTimes = [483, 217, 167, 467]
const outCubic = (t: number) => 1 - (1 - t) ** 3
const inOutCubic = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - 4 * (1 - t) ** 3)
const wave = (t: number, duration: number) => Math.sin((t * turn) / duration)
const styleKey = (s: Skins) => [s.ball, s.tube, s.theme, s.effect].join('/')

function shape(c: CanvasRenderingContext2D, t: Box) {
  const r = t.w * 0.46
  c.beginPath()
  c.roundRect(t.x - r, mouth(t) + t.d * 0.062, 2 * r, t.h - t.d * 0.09, [r * 0.14, r * 0.14, r, r])
}

export class Renderer {
  private c: CanvasRenderingContext2D
  private width = 0
  private height = 0
  private top = 0
  private bottom = 0
  private starX = 0
  private starY = 0
  private board?: Board
  private boxes: Box[] = []
  private oldBoxes: Box[] = []
  private added = -Infinity
  private intro = -Infinity
  private selected = -1
  private selAt = 0
  private invalidAt = -Infinity
  private invalidTube = -1
  private cancellations = new Map<number, number>()
  private shuffle?: { index: number; start: number; old: Ball[] }
  private flights = new Map<string, Flight>()
  private seals = new Map<number, Full>()
  private pops = new Map<number, number>()
  private reveals = new Map<string, { start: number; burst: boolean }>()
  private thaws = new Map<string, { at: number; ice: number }>()
  private shifts = new Map<string, { from: number; time: number }>()
  private vines = new Map<number, number>()
  private curtains = new Map<number, number>()
  private exits = new Map<number, { start: number; duration: number }>()
  private guide = -1
  private guideAt = -Infinity
  private lastGuide = -1
  private fx = new Effects()
  private skin = styleFor(defaultSkins)
  private key = ''
  private stamps = new Map<string, HTMLCanvasElement>()
  private glassCache = new Map<string, HTMLCanvasElement>()
  private state: State = {
    selected: -1,
    shuffle: false,
    guide: -1,
    skins: defaultSkins,
    patterns: false,
    water: false,
  }
  private lastPaint = 0
  constructor(private canvas: HTMLCanvasElement) {
    this.c = canvas.getContext('2d')!
  }

  resize(w: number, h: number, top: number, bottom: number, starX: number, starY: number) {
    this.width = w
    this.height = h
    this.top = top
    this.bottom = bottom
    this.starX = starX
    this.starY = starY
    const ratio = window.devicePixelRatio || 1
    if (this.canvas.width !== Math.round(w * ratio) || this.canvas.height !== Math.round(h * ratio)) {
      this.canvas.width = Math.round(w * ratio)
      this.canvas.height = Math.round(h * ratio)
    }
    this.c.setTransform(ratio, 0, 0, ratio, 0, 0)
    if (this.board) this.arrange(this.board)
  }
  private arrange(b: Board) {
    this.board = b
    this.boxes = layout(b, this.width, this.height, this.top, this.bottom)
    this.glassCache.clear()
  }
  spawn(b: Board, now: number) {
    this.arrange(b)
    this.intro = now
    this.selected = this.invalidTube = this.lastGuide = this.guide = -1
    this.invalidAt = this.added = this.guideAt = -Infinity
    this.shuffle = undefined
    for (const m of [
      this.cancellations,
      this.flights,
      this.seals,
      this.pops,
      this.reveals,
      this.thaws,
      this.shifts,
      this.vines,
      this.curtains,
      this.exits,
    ])
      m.clear()
    this.fx.clear()
  }
  skipIntro() {
    this.intro = -Infinity
  }
  hit(x: number, y: number) {
    return hitTest(this.boxes, x, y, this.selected)
  }
  debug() {
    return {
      tubes: this.boxes,
      selected: this.selected,
      flights: [...this.flights.values()].map((f) => ({
        from: f.from,
        to: f.to,
        start: f.start,
        arcStart: f.start + f.lift,
        arc: f.arc,
        end: f.end,
      })),
      pools: this.fx.debug(),
      paintMs: this.lastPaint,
    }
  }
  select(index: number, now: number) {
    this.skipIntro()
    if (this.selected >= 0 && index !== this.selected) this.cancellations.set(this.selected, now)
    this.selected = index
    this.selAt = now
    this.cancellations.delete(index)
  }
  invalid(index: number, now: number) {
    this.invalidAt = now
    this.invalidTube = index
  }
  add(b: Board, now: number) {
    this.skipIntro()
    this.oldBoxes = this.boxes
    this.added = now
    this.arrange(b)
    this.selected = -1
  }
  /**
   * The controller has already committed the move. Hide only the reserved
   * ball IDs from the static layer, so other pairs can start immediately.
   */
  step(record: RecordStep, now: number, undo: boolean, combo: number) {
    this.selected = -1
    this.skipIntro()
    const { before, after, fromTube: from, toTube: to, count } = record
    const magnet = record.magnetSnapshot ?? []
    const normal = 220 + 45 * (count - 1)
    const result =
      record.kind === 'shuffle'
        ? 883
        : undo
          ? 240 + 30 * (count + magnet.length - 1)
          : normal + (magnet.length ? 220 + 360 + (magnet.length - 1) * 70 : 0)
    const land = now + result
    if (record.kind === 'shuffle') {
      this.shuffle = { index: from, start: now, old: (undo ? after : before).tubes[from].balls }
    } else {
      const oldTarget = before.tubes[to].balls.length
      for (let i = 0; i < count + magnet.length; i++) {
        const extra = magnet[i - count]
        const src = extra?.fromTube ?? from
        const slot = extra?.fromSlot ?? before.tubes[from].balls.length - i - 1
        const ball = before.tubes[src].balls[slot]
        const targetSlot = oldTarget + i
        let f: Flight
        if (undo) {
          const start = now + (count + magnet.length - i - 1) * 30
          f = {
            ball,
            from: to,
            to: src,
            sourceSlot: targetSlot,
            destSlot: slot,
            start,
            lift: 75,
            arc: 90,
            end: start + 240,
            portal: false,
            landed: false,
          }
        } else if (extra) {
          const start = now + normal + 70 * (i - count)
          f = {
            ball,
            from: src,
            to,
            sourceSlot: slot,
            destSlot: targetSlot,
            start,
            lift: 220,
            arc: 360,
            end: start + 580,
            portal: true,
            landed: false,
          }
        } else {
          const arcAt = now + i * 45
          const lift = i ? Math.min(80, i * 45) : 0
          f = {
            ball,
            from: src,
            to,
            sourceSlot: slot,
            destSlot: targetSlot,
            start: arcAt - lift,
            lift,
            arc: 120,
            end: arcAt + 220,
            portal: false,
            landed: false,
          }
        }
        this.flights.set(ball.id, f)
      }
      if (magnet.length) {
        const initial = undo ? after : before
        const target = undo ? before : after
        target.tubes.forEach((t, k) =>
          t.balls.forEach((ball, slot) => {
            const j = initial.tubes[k]?.balls.findIndex((b) => b.id === ball.id)
            if (j >= 0 && j !== slot)
              this.shifts.set(ball.id, { from: j, time: undo ? now : now + normal + 220 })
          }),
        )
      }
      if (record.wasTargetCompletedAfter) {
        if (undo) {
          this.seals.delete(to)
          this.pops.set(to, now)
        } else {
          this.pops.delete(to)
          this.seals.set(to, {
            land,
            tube: to,
            color: record.colorId,
            combo,
            popped: false,
            cookie: before.cookie === record.colorId,
            effect: this.state.skins.effect,
          })
        }
      }
    }
    for (const id of record.revealedQuestionBallIds)
      this.reveals.set(id, {
        start: undo ? land : record.kind === 'shuffle' ? land - 200 : now,
        burst: false,
      })
    for (const change of record.thawedFrozenDeltas) {
      if (undo) this.thaws.delete(change.ballId)
      else this.thaws.set(change.ballId, { at: land, ice: change.prevIce })
    }
    for (const i of record.unlockedVineTubeIds)
      if (undo) this.vines.delete(i)
      else this.vines.set(i, land)
    for (const i of record.unlockedCurtainTubeIds)
      if (undo) this.curtains.delete(i)
      else this.curtains.set(i, land)
    if (record.limitOutTubeId !== undefined) {
      if (undo) this.exits.delete(from)
      else
        this.exits.set(from, {
          start: now,
          duration: stepTimes[Math.min(3, Math.max(0, 3 - (after.tubes[from].limit ?? 0)))],
        })
    }
    return result
  }
  win(now: number) {
    this.fx.win(now, this.width, this.height)
  }

  /** Filter once on skin changes. Run no per-frame blur/filter over the board. */
  private texture(key: string, filter: string) {
    const image = art(key)
    if (filter === 'none' || !image.naturalWidth) return image
    let cached = this.stamps.get(key)
    if (!cached) {
      cached = document.createElement('canvas')
      cached.width = image.naturalWidth
      cached.height = image.naturalHeight
      const ctx = cached.getContext('2d')!
      ctx.filter = filter
      ctx.drawImage(image, 0, 0)
      this.stamps.set(key, cached)
    }
    return cached
  }

  /** Split the rolled rim and foot in texture space exactly once. Drawing at
   * native backing-store size keeps the dense boards off the resampling path. */
  private glass(b: Box, front: boolean) {
    const { w, h, x, d } = b,
      c = this.c,
      y = mouth(b)
    if (!front) {
      shape(c, b)
      c.fillStyle = this.skin.light ? 'rgba(18,28,48,.14)' : 'rgba(255,255,255,.08)'
      c.fill()
      c.strokeStyle = this.skin.wall
      c.lineWidth = Math.max(0.9, d * 0.048)
      c.stroke()
    }
    const ratio = window.devicePixelRatio || 1
    const width = Math.ceil(w * ratio),
      height = Math.ceil(h * ratio)
    const key = width + 'x' + height
    let stamp = this.glassCache.get(key)
    if (!stamp) {
      stamp = document.createElement('canvas')
      stamp.width = width
      stamp.height = height
      const out = stamp.getContext('2d')!
      out.imageSmoothingQuality = 'high'
      const image = this.texture('tube' + this.skin.tube, this.skin.tubeFilter)
      const iw = image.width,
        ih = image.height
      const head = Math.round(ih * 0.16),
        foot = Math.round(ih * 0.2)
      const rh = Math.round(Math.min(height * 0.22, width * 0.59)),
        rf = Math.round(Math.min(height * 0.25, width * 0.74))
      out.drawImage(image, 0, 0, iw, head, 0, 0, width, rh)
      out.drawImage(image, 0, head, iw, ih - head - foot, 0, rh, width, height - rh - rf)
      out.drawImage(image, 0, ih - foot, iw, foot, 0, height - rf, width, rf)
      this.glassCache.set(key, stamp)
    }
    const frost = this.skin.tube === 1
    const alpha = c.globalAlpha
    c.globalAlpha *= front ? (frost ? 0.18 : 0.38) : frost ? 0.22 : 0.64
    c.drawImage(stamp, x - w / 2, y, w, h)
    c.globalAlpha = alpha
    if (front) {
      c.save()
      c.strokeStyle = this.skin.light ? '#1538608c' : '#e0f4ff94'
      c.lineWidth = Math.max(0.88, d * 0.026)
      c.beginPath()
      c.ellipse(x, y + d * 0.081, w * 0.476, d * 0.063, 0, 0, turn)
      c.stroke()
      c.strokeStyle = '#ffffff9a'
      c.lineCap = 'round'
      c.lineWidth = Math.max(0.86, d * 0.032)
      c.beginPath()
      c.moveTo(x - w * 0.434, y + d * 0.2)
      c.lineTo(x - w * 0.434, y + h * 0.52)
      c.stroke()
      c.restore()
    }
  }
  private marble(
    ball: Ball,
    x: number,
    y: number,
    d: number,
    now: number,
    hidden = ball.hidden,
    ice = ball.ice,
  ) {
    const c = this.c,
      p = palette[ball.color]
    c.save()
    c.translate(x, y)
    if (this.skin.light) {
      c.lineWidth = 1.5
      c.strokeStyle = 'rgba(20,28,44,.32)'
      c.beginPath()
      c.arc(0, 0, d * 0.5, 0, turn)
      c.stroke()
    }
    if (hidden) c.drawImage(art('question'), -d / 2, -d / 2, d, d)
    else {
      const texture = this.texture('ball' + ball.color, this.skin.ballFilter)
      c.drawImage(texture, -d / 2, -d / 2, d, d)
      if (this.skin.ball > 0) {
        c.save()
        const n = this.skin.ball
        c.rotate(n * 0.55)
        c.strokeStyle = n % 2 ? '#fffbd7ae' : p.highlight
        c.lineWidth = d * (0.015 + 0.006 * (n % 4))
        for (let j = 0; j < 1 + (n % 5); j++) {
          c.beginPath()
          c.arc(0, 0, d * (0.42 - j * 0.034), j * 0.39, 1.18 + j * 0.39)
          c.stroke()
        }
        c.restore()
      }
      if (this.state.patterns) this.glyph(p.glyph, d)
      if (ball.magnet) {
        c.save()
        c.strokeStyle = '#ffdd74'
        c.lineWidth = d * 0.06
        c.beginPath()
        c.arc(0, 0, d * (0.49 + 0.025 * wave(now, 740)), 0, turn)
        c.stroke()
        c.drawImage(art('magnet'), -d * 0.4, -d * 0.4, d * 0.8, d * 0.8)
        c.restore()
      }
    }
    if (ice) {
      c.globalAlpha *= ice >= 2 ? 0.88 : 0.63
      c.drawImage(art('ice'), -d * 0.535, -d * 0.535, d * 1.07, d * 1.07)
      if (ice === 1) {
        c.strokeStyle = '#f1ffff'
        c.lineWidth = Math.max(1, d * 0.05)
        c.beginPath()
        c.moveTo(-0.25 * d, -0.49 * d)
        c.lineTo(0.08 * d, -0.1 * d)
        c.lineTo(-0.1 * d, 0.08 * d)
        c.lineTo(0.22 * d, 0.47 * d)
        c.stroke()
      }
    }
    c.restore()
  }
  private glyph(text: string, d: number) {
    const c = this.c
    c.font = '900 ' + d * 0.46 + 'px system-ui, sans-serif'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.lineJoin = 'round'
    c.strokeStyle = '#141535'
    c.lineWidth = Math.max(1.8, d * 0.072)
    c.strokeText(text, 0, 0)
    c.fillStyle = '#ffffff'
    c.fillText(text, 0, 0)
  }
  private liquid(t: Box, ball: Ball, y: number, now: number, surface: boolean) {
    const c = this.c,
      p = palette[ball.color],
      d = t.d
    c.save()
    shape(c, t)
    c.clip()
    const g = c.createLinearGradient(t.x - d * 0.55, 0, t.x + d * 0.55, 0)
    g.addColorStop(0, p.rim)
    g.addColorStop(0.19, p.highlight)
    g.addColorStop(0.37, p.color)
    g.addColorStop(0.85, p.color)
    g.addColorStop(1, p.rim)
    const crest = y - d * 0.52
    const ripple = wave(now + t.x * 9 + y * 2, 1580) * d * 0.062
    c.fillStyle = g
    c.beginPath()
    c.moveTo(t.x - d * 0.6, y + d * 0.64)
    c.lineTo(t.x - d * 0.6, crest - ripple)
    c.bezierCurveTo(
      t.x - d * 0.43,
      crest + 0.21 * d,
      t.x + 0.28 * d,
      crest - 0.12 * d,
      t.x + 0.6 * d,
      crest + ripple,
    )
    c.lineTo(t.x + d * 0.6, y + d * 0.64)
    c.closePath()
    c.fill()
    if (surface) {
      c.fillStyle = p.highlight
      c.beginPath()
      c.ellipse(t.x, crest + 0.012 * d, d * 0.55, d * (0.09 + 0.02 * wave(now, 980)), ripple / d, 0, turn)
      c.fill()
      c.beginPath()
      c.ellipse(t.x - d * 0.23, crest - 0.014 * d, d * 0.16, d * 0.024, ripple / d, 0, turn)
      c.fillStyle = '#ffffffb0'
      c.fill()
    }
    const bubble = (now * 0.0006 + t.x * 6 + y * 2) % 1
    c.fillStyle = '#ffffff65'
    c.beginPath()
    c.arc(t.x + 0.3 * d, y + d * (0.43 - bubble * 0.78), 0.056 * d * Math.sin(Math.PI * bubble), 0, turn)
    c.fill()
    c.translate(t.x, y)
    if (this.state.patterns) this.glyph(p.glyph, d)
    c.restore()
  }
  private pieces(t: Tube, b: Box, index: number, now: number, intro: number) {
    const c = this.c,
      d = b.d,
      n = t.balls.length
    const selected = this.selected === index
    const consecutive = selected ? run(t) : 0
    const drop = now - (this.cancellations.get(index) ?? -Infinity)
    if (drop >= 150) this.cancellations.delete(index)
    const shuffle = this.shuffle?.index === index ? this.shuffle : null
    for (let j = 0; j < n; j++) {
      const ball = t.balls[j],
        flight = this.flights.get(ball.id)
      if (flight && now < flight.end) continue
      const resting = slotY(b, j)
      let x = b.x,
        y = resting,
        sx = 1,
        sy = 1,
        hidden = !!ball.hidden
      if (intro < 520) {
        const progress = clamp((intro - j * 25) / 140)
        if (!progress) continue
        sx = sy = back(progress)
        y -= (1 - progress) ** 2 * d * 0.65
      }
      const shift = this.shifts.get(ball.id)
      if (shift) {
        const u = clamp((now - shift.time) / 140)
        y = mix(slotY(b, shift.from), resting, sine(u))
        if (u >= 1) this.shifts.delete(ball.id)
      }
      if (flight) {
        const age = now - flight.end
        if (age < 80) {
          const a =
            age < 25 ? age / 25 : age < 55 ? mix(1, -1 / 3, (age - 25) / 30) : mix(-1 / 3, 0, (age - 55) / 25)
          sx = 1 + 0.1 * a
          sy = 1 - 0.12 * a
          y += (1 - sy) * d * 0.5
        }
      }
      if (j === n - 1) {
        if (selected) {
          const age = now - this.selAt
          y = mix(resting, raised(b) + d * 0.03 * wave(age, 1400), outCubic(clamp(age / 100)))
          const stretch = 1 - clamp(age / 40)
          sx = 1 - 0.06 * stretch
          sy = 1 + 0.08 * stretch
        } else if (drop < 150) {
          y = mix(raised(b), resting, clamp(drop / 100) ** 2)
          if (drop >= 100) {
            const a = (0.06 * (150 - drop)) / 50
            sx = 1 + a
            sy = 1 - a
          }
        }
      }
      if (shuffle && !ball.ice) {
        const u = clamp((now - shuffle.start) / 883)
        const initial = shuffle.old.findIndex((p) => p.id === ball.id)
        const spin = (u * 2 + j / n) * turn
        const spread = Math.sin(u * Math.PI)
        x += Math.cos(spin) * spread * d * 0.65
        y = mix(slotY(b, initial), resting, sine(u)) + Math.sin(spin) * spread * d * 0.55
        sx = sy = 1 - spread * 0.28
      }
      const reveal = this.reveals.get(ball.id)
      if (reveal) {
        const age = now - reveal.start
        if (age < 100) hidden = !hidden
        sx *= Math.abs(1 - 2 * clamp(age / 200))
        if (!hidden && !reveal.burst && age >= 100) {
          this.fx.burst(reveal.start + 100, x, y, d * 0.68, 6, 320, 'star', '#fff8da')
          reveal.burst = true
        }
        if (age >= 200) this.reveals.delete(ball.id)
      }
      let ice = ball.ice
      const thaw = this.thaws.get(ball.id)
      if (thaw) {
        if (now < thaw.at) ice = thaw.ice
        else {
          this.fx.burst(thaw.at, x, y, d, 12, 300, 'ice', '#c6f5ffcc')
          this.thaws.delete(ball.id)
        }
      }
      if (this.state.water && y === resting && !hidden && !ice && !ball.magnet && !shuffle)
        this.liquid(b, ball, y, now, t.balls[j + 1]?.color !== ball.color || (selected && j === n - 2))
      else {
        c.save()
        c.translate(x, y)
        c.scale(sx, sy)
        this.marble(ball, 0, 0, d, now, hidden, ice)
        c.restore()
      }
      if (j >= n - consecutive && j < n - 1) {
        c.save()
        c.strokeStyle = palette[ball.color].highlight
        c.globalAlpha *= 0.8 + 0.18 * wave(now, 1000)
        c.lineWidth = Math.max(1.8, d * 0.058)
        c.beginPath()
        c.arc(x, y, d * 0.49, 0, turn)
        c.stroke()
        c.restore()
      }
    }
  }

  private decor(t: Tube, b: Box, i: number, now: number) {
    const c = this.c,
      d = b.d,
      x = b.x,
      y = mouth(b)
    const vine = this.vines.get(i),
      curtain = this.curtains.get(i)
    if (t.vine || vine !== undefined) {
      const frac = vine === undefined ? 0 : clamp((now - vine) / 480)
      c.save()
      c.globalAlpha *= 1 - frac
      c.drawImage(art('vine'), x - b.w * 0.56, y + d * 0.16 + frac * d, b.w * 1.12, b.h - d * 0.28)
      c.restore()
      if (vine !== undefined && frac >= 1) {
        this.fx.burst(vine + 480, x, b.y, d, 12, 360, 'leaf', '#7ed242')
        this.vines.delete(i)
      }
    }
    if (t.curtain || curtain !== undefined) {
      const frac = curtain === undefined ? 0 : clamp((now - curtain) / 420)
      c.save()
      c.globalAlpha *= 1 - frac * frac
      const h = (b.h + d * 0.18) * (1 - frac)
      c.fillStyle = '#671335'
      c.beginPath()
      c.roundRect(x - b.w * 0.48, y, b.w * 0.96, h, d * 0.22)
      c.fill()
      c.drawImage(art('curtain'), x - b.w * 0.56, y - d * 0.06, b.w * 1.12, h)
      c.restore()
      if (curtain !== undefined && frac >= 1) {
        for (const sign of [-1, 1])
          this.fx.burst(curtain + 420, x + d * 0.5 * sign, y, d, 9, 500, 'star', '#ffe588')
        this.curtains.delete(i)
      }
    }
    if (t.limit !== undefined && !completed(t)) {
      const e = this.exits.get(i)
      const progress = e ? clamp((now - e.start) / e.duration) : 1
      if (e && progress === 1) {
        this.fx.burst(now, x, y, d, 6, 300, 'leaf', '#92dc47')
        this.exits.delete(i)
      }
      c.save()
      c.drawImage(
        art('vine'),
        x - b.w * 0.53,
        y - d * 0.5,
        b.w * 1.06,
        (0.8 + 0.12 * t.limit + 0.16 * (1 - progress)) * d,
      )
      const r = Math.max(8, d * 0.33)
      c.translate(x, y - d * 0.25)
      c.rotate(Math.sin(progress * Math.PI) * 0.3)
      c.fillStyle = t.limit ? '#235c37' : '#8c2133'
      c.beginPath()
      c.arc(0, 0, r, 0, turn)
      c.fill()
      c.strokeStyle = '#ffedac'
      c.lineWidth = 1.5
      c.stroke()
      c.fillStyle = '#fff'
      c.font = '900 ' + r * 1.48 + 'px system-ui'
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      c.fillText(String(t.limit), 0, 0)
      c.restore()
    }
    if (this.board?.cookie && !t.vine && !t.curtain && !completed(t)) {
      const j = t.balls.findLastIndex((ball) => ball.color === this.board?.cookie && !ball.hidden)
      if (j >= 0 && !this.flights.has(t.balls[j].id)) {
        c.drawImage(art('cookie'), x + d * 0.06, slotY(b, j), d * 0.48, d * 0.46)
      }
    }
  }
  private glow(b: Box, color: string, alpha: number, scale = 1) {
    const c = this.c
    c.save()
    c.globalAlpha *= alpha
    c.translate(b.x, b.y)
    c.scale(scale, scale)
    c.translate(-b.x, -b.y)
    shape(c, b)
    c.strokeStyle = color
    c.lineWidth = b.d * 0.09
    c.shadowBlur = b.d * 0.29
    c.shadowColor = color
    c.stroke()
    c.restore()
  }
  private seal(b: Box, effect: string, elapsed: number, now: number, opening = false) {
    if (elapsed < 0 || effect === 'EFFECT_none') return
    const c = this.c,
      x = b.x,
      y = mouth(b),
      d = b.d
    c.save()
    if (opening) {
      const u = clamp(elapsed / 133)
      c.translate(x, y - 1.5 * d * u)
      c.rotate(u * 0.6)
      c.globalAlpha *= 1 - u
    } else c.translate(x, y)
    if (effect === 'EFFECT_candle') {
      c.globalAlpha *= clamp(elapsed / 260)
      c.rotate(0.025 * wave(now, 860))
      const w = 0.7 * d,
        h = 1.47 * d
      const flame = clamp((elapsed - 260) / 350)
      if (flame > 0) {
        const aura = c.createRadialGradient(0, -d, 0, 0, -d, d * 0.76)
        aura.addColorStop(0, '#ffdd91c0')
        aura.addColorStop(1, '#ffb93200')
        c.save()
        c.globalAlpha *= flame * (0.85 + 0.14 * wave(now, 640))
        c.fillStyle = aura
        c.fillRect(-d, -2 * d, d * 2, d * 2)
        c.restore()
      }
      c.beginPath()
      c.rect(-w / 2, -h * (0.55 + 0.3 * flame), w, h * 1.1)
      c.clip()
      c.drawImage(art('candle'), -w / 2, -h + d * 0.24, w, h)
    } else {
      const squash = Math.sin(Math.PI * clamp((elapsed - 360) / 140))
      const offset = ((1 - clamp(elapsed / 360) ** 2) * d * 1.4) / 1.02
      c.translate(0, -offset)
      c.scale(1 + squash * 0.08, 1 - squash * 0.14)
      c.drawImage(art('stopper'), -0.53 * d, -0.47 * d, 1.06 * d, 0.66 * d)
    }
    c.restore()
  }
  private drawTube(b: Box, t: Tube, i: number, now: number) {
    const c = this.c
    const intro = now - this.intro - b.col * 18
    if (intro < 0) return
    c.save()
    c.translate(b.x, b.y)
    if (intro < 360) {
      const p = clamp(intro / 360)
      const s = 0.92 + 0.08 * back(p)
      c.scale(s, s)
      c.globalAlpha = clamp(p * 2.5)
    }
    if (now - this.added < 380) {
      const a = this.oldBoxes[i]
      if (a) {
        const p = inOutCubic(clamp((now - this.added) / 280))
        c.translate((a.x - b.x) * (1 - p), (a.y - b.y) * (1 - p))
        c.scale(mix(a.w / b.w, 1, p), mix(a.h / b.h, 1, p))
      } else {
        const p = clamp((now - this.added - 60) / 320)
        const s = 0.2 + 0.8 * back(p)
        c.scale(s, s)
        c.globalAlpha *= p
      }
    }
    const shake = now - this.invalidAt
    if (i === this.invalidTube && shake < 160) c.translate(4 * wave(shake, 40), 0)
    if (this.shuffle?.index === i) {
      const p = (now - this.shuffle.start) / 883
      c.translate(0, -b.d * Math.sin(Math.PI * p) * 0.32)
      c.rotate(((Math.sin(p * turn * 5) * Math.PI) / 15) * Math.sin(p * Math.PI))
    }
    const canShuffle = this.state.shuffle && eligible(t)
    if (canShuffle) c.translate(0, -b.d * 0.12)
    c.translate(-b.x, -b.y)
    const selected = this.selected === i
    if (selected || canShuffle)
      this.glow(b, canShuffle ? '#ffe878' : '#b1f8ff', 0.86 + 0.12 * wave(now, 1200), b.d < 24 ? 1.06 : 1.02)
    if (this.selected >= 0 && !selected && this.board && canMove(this.board, this.selected, i)) {
      const ball = this.board.tubes[this.selected].balls.at(-1)!
      const tone = palette[ball.color]
      c.save()
      c.beginPath()
      c.ellipse(b.x, mouth(b) + b.d * 0.082, b.w * 0.5, b.d * 0.14, 0, 0, turn)
      c.strokeStyle = tone.highlight
      c.lineWidth = b.d * 0.12
      c.globalAlpha *= 0.4 + 0.15 * wave(now, 1000)
      c.stroke()
      c.restore()
      this.glow(b, tone.rim, 0.4 + 0.15 * wave(now, 1000))
    }
    this.glass(b, false)
    this.pieces(t, b, i, now, intro)
    this.glass(b, true)
    if (now - this.added < 380 && i === this.oldBoxes.length) {
      const frac = clamp((now - this.added - 60) / 320)
      c.save()
      shape(c, b)
      c.clip()
      c.globalAlpha *= Math.sin(frac * Math.PI)
      c.fillStyle = '#edffff'
      c.fillRect(b.x - b.w / 2, mouth(b) + frac * b.h, b.w, b.d * 0.4)
      c.restore()
    }
    this.decor(t, b, i, now)
    const full = this.seals.get(i)
    if (completed(t)) {
      const age = full ? now - full.land : Infinity
      if (age >= 0 && age < 467) this.glow(b, '#fffbe0', Math.sin((age * Math.PI) / 467))
      this.seal(b, full?.effect ?? this.state.skins.effect, age, now)
    }
    const pop = this.pops.get(i)
    if (pop !== undefined) {
      if (now - pop < 133) this.seal(b, this.state.skins.effect, now - pop, now, true)
      else this.pops.delete(i)
    }
    c.restore()
  }
  private portal(x: number, y: number, d: number, t: number) {
    const c = this.c
    c.save()
    c.translate(x, y)
    c.rotate(t * turn * 1.5)
    c.globalAlpha *= Math.sin(Math.PI * t)
    for (let j = 0; j < 4; j++) {
      c.rotate(turn * 0.25)
      c.beginPath()
      c.ellipse(0, 0, d * 0.7, d * 0.55, 0.36, 0, Math.PI * 0.65)
      c.strokeStyle = j % 2 ? '#ffc753' : '#be83ff'
      c.lineWidth = d * 0.095
      c.stroke()
    }
    c.restore()
  }
  private drawFlight(f: Flight, now: number) {
    const a = this.boxes[f.from],
      b = this.boxes[f.to]
    if (!a || !b) return
    const fromY = slotY(a, f.sourceSlot),
      toY = slotY(b, f.destSlot)
    let x = a.x,
      y = fromY,
      scale = 1
    const u = now - f.start
    if (f.portal) {
      const k = clamp(u / 580)
      this.portal(x, y, a.d, k)
      this.portal(b.x, raised(b), b.d, k)
      if (u > 220) {
        const p = (u - 220) / 360
        if (p < 0.42) scale = 1 - p / 0.42
        else {
          scale = back(clamp((p - 0.42) / 0.32))
          x = b.x
          y = mix(raised(b), toY, clamp((p - 0.62) / 0.38) ** 2)
        }
      }
    } else if (u < f.lift) y = mix(fromY, raised(a), outCubic(clamp(u / f.lift)))
    else if (u < f.lift + f.arc) {
      const t = sine(clamp((u - f.lift) / f.arc))
      x = mix(a.x, b.x, t)
      y = bezier(raised(a), Math.min(raised(a), raised(b)) - arcRatio * a.d, raised(b), t)
    } else {
      x = b.x
      y = mix(raised(b), toY, clamp((u - f.lift - f.arc) / (f.end - f.start - f.lift - f.arc)) ** 2)
    }
    if (this.state.water)
      this.fx.burst(now, x, y + scale * a.d * 0.4, a.d * 0.3, 1, 140, 'drop', palette[f.ball.color].rim)
    this.marble(f.ball, x, y, a.d * scale, now, f.portal && u < 220 ? f.ball.hidden : false)
  }

  private drawGuide(now: number, index: number) {
    if (index !== this.guide) {
      this.lastGuide = this.guide
      this.guide = index
      this.guideAt = now
    }
    const p = clamp((now - this.guideAt) / 233)
    const b = this.boxes[index] ?? this.boxes[this.lastGuide]
    if (!b || (index < 0 && p >= 1)) return
    const c = this.c
    const x = mix(this.boxes[this.lastGuide]?.x ?? b.x, b.x, sine(p))
    const y = Math.min(this.bottom - b.d * 0.25, b.y + b.h * 0.47)
    const pulse = (1 + wave(now, 667)) * 0.5
    const d = b.d * (1.22 - 0.18 * pulse)
    c.save()
    c.globalAlpha = index < 0 ? 1 - p : this.lastGuide < 0 ? p : 1
    c.translate(x, y + b.d * 0.13 * (1 - pulse))
    c.strokeStyle = '#fff4cf'
    c.lineWidth = 2
    c.beginPath()
    c.arc(0, 0, d * (0.15 + 0.14 * (1 - pulse)), 0, turn)
    c.stroke()
    c.rotate(-0.3)
    c.drawImage(art('hand'), -0.4 * d, -0.09 * d, d, d * 1.12)
    c.restore()
  }

  frame(b: Board, now: number, state: State) {
    const start = performance.now()
    if (!this.boxes.length || this.boxes.length !== b.tubes.length) this.arrange(b)
    this.board = b
    this.state = state
    const key = styleKey(state.skins)
    if (key !== this.key) {
      this.stamps.clear()
      this.glassCache.clear()
      this.skin = styleFor(state.skins)
      this.key = key
    }
    this.selected = state.selected
    if (this.shuffle && now - this.shuffle.start >= 883) this.shuffle = undefined
    for (const [id, f] of this.flights) {
      if (!f.landed && now >= f.end) {
        f.landed = true
        if (state.water) {
          const box = this.boxes[f.to]
          this.fx.burst(
            f.end,
            box.x,
            slotY(box, f.destSlot) - box.d * 0.5,
            box.d,
            10,
            533,
            'drop',
            palette[f.ball.color].rim,
          )
        }
      }
      if (now >= f.end + 80) this.flights.delete(id)
    }
    for (const [i, s] of this.seals) {
      const impact = s.land + (s.effect === 'EFFECT_none' ? 200 : 360)
      if (!s.popped && now >= impact) {
        s.popped = true
        this.fx.complete(this.boxes[i], s.effect, s.color, s.combo, s.land, impact, now)
      }
      if (now > s.land + 1000) this.seals.delete(i)
    }
    const c = this.c
    c.clearRect(0, 0, this.width, this.height)
    c.save()
    c.translate(0, this.fx.shake(now))
    const shade = state.shuffle ? 1 : this.shuffle ? 1 - clamp((now - this.shuffle.start) / 180) : 0
    for (let i = 0; i < this.boxes.length; i++) {
      if (!shade || !eligible(b.tubes[i])) this.drawTube(this.boxes[i], b.tubes[i], i, now)
    }
    if (shade) {
      c.fillStyle = 'rgba(10,8,30,' + 0.45 * shade + ')'
      c.fillRect(0, 0, this.width, this.height)
      for (let i = 0; i < this.boxes.length; i++)
        if (eligible(b.tubes[i])) this.drawTube(this.boxes[i], b.tubes[i], i, now)
    }
    for (const f of this.flights.values()) if (now < f.end) this.drawFlight(f, now)
    for (const s of this.seals.values())
      if (s.cookie && now >= s.land && now < s.land + 350) {
        const t = clamp((now - s.land) / 350)
        const box = this.boxes[s.tube],
          d = mix(box.d, 80, back(t))
        c.drawImage(
          art('cookie'),
          mix(box.x, this.width / 2, sine(t)) - d / 2,
          mix(mouth(box), this.height / 2, t * t) - d / 2,
          d,
          d,
        )
      }
    this.drawGuide(now, state.guide)
    c.restore()
    this.fx.draw(
      c,
      now,
      this.width,
      this.height,
      mouth(this.boxes[0]) - this.boxes[0].d * 0.88,
      this.starX,
      this.starY,
    )
    this.lastPaint = performance.now() - start
  }
}
