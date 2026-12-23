import { TIMING } from '../core/constants';

export interface ConfettiParticle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rotation: number;
  vRot: number;
  color: string;
  life: number;
  maxLife: number;
  shape: 'rect' | 'circle';
}

export interface SparkleParticle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
  kind: 'star' | 'ice' | 'leaf' | 'water' | 'flame';
}

export interface FlyStarItem {
  active: boolean;
  startX: number;
  startY: number;
  ctrlX: number;
  ctrlY: number;
  targetX: number;
  targetY: number;
  elapsed: number;
  duration: number;
  delay: number;
  onArrive?: () => void;
}

export interface FloatingPraise {
  active: boolean;
  text: string;
  color: string;
  glow: string;
  elapsed: number;
  duration: number;
  fadeOutQuick: boolean;
}

const CONFETTI_COLORS = [
  '#F67500', '#33C25D', '#F9CA09', '#00B3B3', '#F47DE4', '#8885ED', '#FF5964', '#FFFFFF',
];

/**
 * Pre-allocated Zero-GC Object Pools (ball_sort_ingame_vfx_feedback_spec.md 10.1):
 * - ConfettiParticlePool: 96 pre-allocated (cap 240)
 * - SparkleStarPool: 64 pre-allocated (cap 160)
 * - FlyStarHudPool: 12 pre-allocated (cap 24)
 * - FloatingPraise: single active slot with 80ms preemption fade
 */
export class VfxSystem {
  public readonly confetti: ConfettiParticle[] = [];
  public readonly sparkles: SparkleParticle[] = [];
  public readonly flyStars: FlyStarItem[] = [];
  public praise: FloatingPraise | null = null;
  private fadingPraise: FloatingPraise | null = null;

  // Camera micro-shake (strictly bounded & resets to exact 0,0)
  public cameraShakeOffsetY = 0;
  private shakeElapsed = 0;
  private shakeDuration = 0;
  private shakeAmp = 0;

  constructor() {
    for (let i = 0; i < 96; i++) {
      this.confetti.push(this.makeEmptyConfetti());
    }
    for (let i = 0; i < 64; i++) {
      this.sparkles.push(this.makeEmptySparkle());
    }
    for (let i = 0; i < 12; i++) {
      this.flyStars.push(this.makeEmptyFlyStar());
    }
  }

  private makeEmptyConfetti(): ConfettiParticle {
    return {
      active: false, x: 0, y: 0, vx: 0, vy: 0,
      size: 6, rotation: 0, vRot: 0, color: '#FFF',
      life: 0, maxLife: 0.9, shape: 'rect',
    };
  }

  private makeEmptySparkle(): SparkleParticle {
    return {
      active: false, x: 0, y: 0, vx: 0, vy: 0,
      size: 6, color: '#FFF', life: 0, maxLife: 0.65, kind: 'star',
    };
  }

  private makeEmptyFlyStar(): FlyStarItem {
    return {
      active: false, startX: 0, startY: 0, ctrlX: 0, ctrlY: 0,
      targetX: 0, targetY: 0, elapsed: 0, duration: TIMING.FLY_STAR_MS, delay: 0,
    };
  }

  private acquireConfetti(): ConfettiParticle | null {
    for (const p of this.confetti) {
      if (!p.active) return p;
    }
    if (this.confetti.length < 240) {
      const p = this.makeEmptyConfetti();
      this.confetti.push(p);
      return p;
    }
    return null;
  }

  private acquireSparkle(): SparkleParticle | null {
    for (const p of this.sparkles) {
      if (!p.active) return p;
    }
    if (this.sparkles.length < 160) {
      const p = this.makeEmptySparkle();
      this.sparkles.push(p);
      return p;
    }
    return null;
  }

  private acquireFlyStar(): FlyStarItem | null {
    for (const s of this.flyStars) {
      if (!s.active) return s;
    }
    if (this.flyStars.length < 24) {
      const s = this.makeEmptyFlyStar();
      this.flyStars.push(s);
      return s;
    }
    return null;
  }

  public spawnTubeCompleteBurst(x: number, y: number, tintHex: string, count = 24): void {
    // 24 confetti pieces in 70-degree upward fan (spec 4.1)
    for (let i = 0; i < count; i++) {
      const p = this.acquireConfetti();
      if (!p) break;
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * (70 * Math.PI / 180);
      const speed = 150 + Math.random() * 210;
      p.active = true;
      p.x = x + (Math.random() - 0.5) * 18;
      p.y = y;
      p.vx = Math.cos(angle) * speed;
      p.vy = Math.sin(angle) * speed;
      p.size = 5 + Math.random() * 5;
      p.rotation = Math.random() * Math.PI * 2;
      p.vRot = (Math.random() - 0.5) * 12;
      p.color = i % 3 === 0 ? tintHex : CONFETTI_COLORS[i % CONFETTI_COLORS.length];
      p.maxLife = 0.75 + Math.random() * 0.25;
      p.life = p.maxLife;
      p.shape = i % 4 === 0 ? 'circle' : 'rect';
    }
    // 10 starlight sparkles
    this.spawnSparkles(x, y, tintHex, 10, 'star');
  }

  public spawnVictoryFireworks(vw: number, vh: number): void {
    const origins = [
      [vw * 0.25, vh * 0.35],
      [vw * 0.50, vh * 0.28],
      [vw * 0.75, vh * 0.35],
    ];
    for (const [ox, oy] of origins) {
      for (let i = 0; i < 28; i++) {
        const p = this.acquireConfetti();
        if (!p) break;
        const a = Math.random() * Math.PI * 2;
        const spd = 120 + Math.random() * 260;
        p.active = true;
        p.x = ox;
        p.y = oy;
        p.vx = Math.cos(a) * spd;
        p.vy = Math.sin(a) * spd - 90;
        p.size = 6 + Math.random() * 5;
        p.rotation = Math.random() * Math.PI * 2;
        p.vRot = (Math.random() - 0.5) * 14;
        p.color = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
        p.maxLife = 1.1 + Math.random() * 0.4;
        p.life = p.maxLife;
        p.shape = i % 3 === 0 ? 'circle' : 'rect';
      }
    }
  }

  public spawnSparkles(
    x: number,
    y: number,
    color: string,
    count: number,
    kind: SparkleParticle['kind'] = 'star'
  ): void {
    for (let i = 0; i < count; i++) {
      const s = this.acquireSparkle();
      if (!s) break;
      const a = Math.random() * Math.PI * 2;
      const spd = kind === 'flame' ? 25 + Math.random() * 45 : 65 + Math.random() * 140;
      s.active = true;
      s.x = x + (Math.random() - 0.5) * 14;
      s.y = y + (Math.random() - 0.5) * 10;
      s.vx = kind === 'flame' ? (Math.random() - 0.5) * 24 : Math.cos(a) * spd;
      s.vy = kind === 'flame' ? -spd : Math.sin(a) * spd - 45;
      s.size = kind === 'ice' ? 6 + Math.random() * 5 : 4 + Math.random() * 5;
      s.color = color;
      s.maxLife = kind === 'flame' ? 0.55 + Math.random() * 0.25 : 0.45 + Math.random() * 0.3;
      s.life = s.maxLife;
      s.kind = kind;
    }
  }

  public spawnFlyStars(
    fromX: number,
    fromY: number,
    targetX: number,
    targetY: number,
    viewportWidth: number,
    count = 3,
    onArrive?: () => void
  ): void {
    for (let i = 0; i < count; i++) {
      const s = this.acquireFlyStar();
      if (!s) break;
      const sideBias = fromX > viewportWidth * 0.5 ? -1 : 1;
      s.active = true;
      s.startX = fromX;
      s.startY = fromY;
      s.ctrlX = (fromX + targetX) * 0.5 + sideBias * Math.min(110, viewportWidth * 0.22);
      s.ctrlY = Math.min(fromY, targetY) - 45;
      s.targetX = targetX;
      s.targetY = targetY;
      s.elapsed = 0;
      s.duration = TIMING.FLY_STAR_MS;
      s.delay = i * TIMING.FLY_STAR_STAGGER_MS;
      s.onArrive = onArrive;
    }
  }

  public showPraise(text: string, color: string, glow: string): void {
    // Preempt existing praise cleanly in 80ms so text never overlaps (spec 5.1)
    if (this.praise && this.praise.active) {
      this.fadingPraise = { ...this.praise, fadeOutQuick: true, elapsed: 0, duration: 80 };
    }
    this.praise = {
      active: true,
      text,
      color,
      glow,
      elapsed: 0,
      duration: TIMING.PRAISE_TOTAL_MS,
      fadeOutQuick: false,
    };
  }

  public triggerCameraMicroShake(ampPx: number, durationMs: number): void {
    this.shakeAmp = ampPx;
    this.shakeDuration = durationMs;
    this.shakeElapsed = 0;
  }

  public clearAll(): void {
    for (const p of this.confetti) p.active = false;
    for (const s of this.sparkles) s.active = false;
    for (const f of this.flyStars) f.active = false;
    this.praise = null;
    this.fadingPraise = null;
    this.cameraShakeOffsetY = 0;
    this.shakeDuration = 0;
  }

  public update(dtMs: number): void {
    const dt = dtMs / 1000;

    // Update confetti
    for (const p of this.confetti) {
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 420 * dt; // gravity
      p.vx *= 0.985;
      p.rotation += p.vRot * dt;
    }

    // Update sparkles
    for (const s of this.sparkles) {
      if (!s.active) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.active = false;
        continue;
      }
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      if (s.kind !== 'flame') {
        s.vy += 260 * dt;
      }
    }

    // Update flying HUD stars
    for (const f of this.flyStars) {
      if (!f.active) continue;
      if (f.delay > 0) {
        f.delay -= dtMs;
        continue;
      }
      f.elapsed += dtMs;
      if (f.elapsed >= f.duration) {
        f.active = false;
        f.onArrive?.();
      }
    }

    // Update praise banners
    if (this.fadingPraise) {
      this.fadingPraise.elapsed += dtMs;
      if (this.fadingPraise.elapsed >= this.fadingPraise.duration) {
        this.fadingPraise = null;
      }
    }
    if (this.praise) {
      this.praise.elapsed += dtMs;
      if (this.praise.elapsed >= this.praise.duration) {
        this.praise = null;
      }
    }

    // Update camera micro-shake with exact zero-return invariant
    if (this.shakeDuration > 0) {
      this.shakeElapsed += dtMs;
      if (this.shakeElapsed >= this.shakeDuration) {
        this.shakeDuration = 0;
        this.cameraShakeOffsetY = 0;
      } else {
        const progress = this.shakeElapsed / this.shakeDuration;
        this.cameraShakeOffsetY = Math.sin(progress * Math.PI) * this.shakeAmp;
      }
    } else {
      this.cameraShakeOffsetY = 0;
    }
  }

  public render(ctx: CanvasRenderingContext2D, vw: number, vh: number): void {
    // 1. Confetti
    for (const p of this.confetti) {
      if (!p.active) continue;
      const alpha = Math.max(0, Math.min(1, p.life / (p.maxLife * 0.45)));
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rotation);
      ctx.fillStyle = p.color;
      if (p.shape === 'rect') {
        ctx.fillRect(-p.size * 0.5, -p.size * 0.3, p.size, p.size * 0.6);
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, p.size * 0.4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 2. Sparkles / Ice shards / Leaves / Flames
    for (const s of this.sparkles) {
      if (!s.active) continue;
      const alpha = Math.max(0, Math.min(1, s.life / s.maxLife));
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(s.x, s.y);
      ctx.fillStyle = s.color;
      if (s.kind === 'star') {
        this.drawFourPointStar(ctx, s.size);
      } else if (s.kind === 'ice') {
        ctx.rotate(s.life * 6);
        ctx.beginPath();
        ctx.moveTo(0, -s.size);
        ctx.lineTo(s.size * 0.7, 0);
        ctx.lineTo(0, s.size);
        ctx.lineTo(-s.size * 0.7, 0);
        ctx.closePath();
        ctx.fill();
      } else if (s.kind === 'leaf') {
        ctx.rotate(s.life * 5);
        ctx.beginPath();
        ctx.ellipse(0, 0, s.size, s.size * 0.5, 0, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, s.size * 0.55, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 3. Flying gold stars to HUD
    for (const f of this.flyStars) {
      if (!f.active || f.delay > 0) continue;
      const rawT = Math.min(1, f.elapsed / f.duration);
      const t = rawT * rawT * rawT; // EaseInCubic acceleration into HUD pill
      const inv = 1 - t;
      const x = inv * inv * f.startX + 2 * inv * t * f.ctrlX + t * t * f.targetX;
      const y = inv * inv * f.startY + 2 * inv * t * f.ctrlY + t * t * f.targetY;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rawT * Math.PI * 2);
      const sc = 0.8 + Math.sin(rawT * Math.PI) * 0.45;
      ctx.scale(sc, sc);
      ctx.fillStyle = '#F9CA09';
      ctx.strokeStyle = '#7A4D00';
      ctx.lineWidth = 1.6;
      this.drawFivePointStar(ctx, 11);
      ctx.restore();
    }

    // 4. Praise banners (Y = 26% safe area, non-blocking)
    if (this.fadingPraise) this.renderPraiseBanner(ctx, this.fadingPraise, vw, vh);
    if (this.praise) this.renderPraiseBanner(ctx, this.praise, vw, vh);
  }

  private renderPraiseBanner(
    ctx: CanvasRenderingContext2D,
    p: FloatingPraise,
    vw: number,
    vh: number
  ): void {
    let scale = 1;
    let alpha = 1;
    let dy = 0;

    if (p.fadeOutQuick) {
      alpha = Math.max(0, 1 - p.elapsed / p.duration);
      scale = 1 + (1 - alpha) * 0.12;
    } else if (p.elapsed < 160) {
      const t = p.elapsed / 160;
      // EaseOutBack 0.3 -> 1.18
      const c1 = 1.70158;
      const c3 = c1 + 1;
      const eased = 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
      scale = 0.3 + eased * 0.88;
      alpha = Math.min(1, t * 1.6);
    } else if (p.elapsed < 240) {
      const t = (p.elapsed - 160) / 80;
      scale = 1.18 - t * 0.18;
    } else if (p.elapsed < 660) {
      scale = 1.0;
    } else {
      const t = Math.min(1, (p.elapsed - 660) / 240);
      alpha = 1 - t * t;
      dy = -36 * t;
    }

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    const cx = vw * 0.5;
    const cy = Math.max(108, vh * 0.24) + dy;
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);

    const fontSize = Math.max(24, Math.min(36, vw * 0.082));
    ctx.font = `900 ${fontSize}px "Nunito", "SF Pro Rounded", "Arial Rounded MT Bold", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 6;
    ctx.strokeStyle = p.glow;
    ctx.strokeText(p.text, 0, 0);
    ctx.fillStyle = p.color;
    ctx.fillText(p.text, 0, 0);
    ctx.restore();
  }

  private drawFourPointStar(ctx: CanvasRenderingContext2D, r: number): void {
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.quadraticCurveTo(r * 0.2, -r * 0.2, r, 0);
    ctx.quadraticCurveTo(r * 0.2, r * 0.2, 0, r);
    ctx.quadraticCurveTo(-r * 0.2, r * 0.2, -r, 0);
    ctx.quadraticCurveTo(-r * 0.2, -r * 0.2, 0, -r);
    ctx.fill();
  }

  private drawFivePointStar(ctx: CanvasRenderingContext2D, r: number): void {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const rad = i % 2 === 0 ? r : r * 0.46;
      const a = (i * Math.PI) / 5 - Math.PI / 2;
      const x = Math.cos(a) * rad;
      const y = Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
}
