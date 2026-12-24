// Pre-allocated object pools (VFX spec §10.1) — zero runtime allocation in steady state.
import { POOLS } from '../core/constants';

export type ParticleKind = 'confetti' | 'star' | 'spark' | 'chip' | 'leaf' | 'drop' | 'dust';

export interface Particle {
  active: boolean;
  kind: ParticleKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  g: number; // px/s² (positive = down)
  life: number; // remaining ms
  maxLife: number;
  rot: number;
  vr: number;
  size: number;
  color: string;
  drag: number;
}

export class Pool<T extends { active: boolean }> {
  items: T[] = [];
  constructor(private factory: () => T, prealloc: number, public max: number) {
    for (let i = 0; i < prealloc; i++) this.items.push(factory());
  }
  acquire(): T | null {
    for (const it of this.items) if (!it.active) {
      it.active = true;
      return it;
    }
    if (this.items.length < this.max) {
      const it = this.factory();
      it.active = true;
      this.items.push(it);
      return it;
    }
    return null; // saturated: drop the effect rather than allocate
  }
  activeCount(): number {
    let n = 0;
    for (const it of this.items) if (it.active) n++;
    return n;
  }
  releaseAll(): void {
    for (const it of this.items) it.active = false;
  }
}

const newParticle = (): Particle => ({ active: false, kind: 'confetti', x: 0, y: 0, vx: 0, vy: 0, g: 0, life: 0, maxLife: 1, rot: 0, vr: 0, size: 4, color: '#fff', drag: 0 });

export class ParticleSystem {
  confetti = new Pool<Particle>(newParticle, POOLS.ConfettiParticlePool.prealloc, POOLS.ConfettiParticlePool.max);
  sparkle = new Pool<Particle>(newParticle, POOLS.SparkleStarPool.prealloc, POOLS.SparkleStarPool.max);

  emit(kind: ParticleKind, x: number, y: number, o: Partial<Particle>): void {
    const pool = kind === 'confetti' ? this.confetti : this.sparkle;
    const p = pool.acquire();
    if (!p) return;
    p.kind = kind;
    p.x = x;
    p.y = y;
    p.vx = o.vx ?? 0;
    p.vy = o.vy ?? 0;
    p.g = o.g ?? 0;
    p.life = p.maxLife = o.maxLife ?? 800;
    p.rot = o.rot ?? Math.random() * Math.PI * 2;
    p.vr = o.vr ?? (Math.random() - 0.5) * 12;
    p.size = o.size ?? 5;
    p.color = o.color ?? '#fff';
    p.drag = o.drag ?? 0.6;
  }

  /** burst in a cone (deg) pointing up */
  burst(kind: ParticleKind, x: number, y: number, n: number, colors: string[], speed: number, spreadDeg: number, life: number, size: number, g: number): void {
    for (let i = 0; i < n; i++) {
      const a = (-90 + (Math.random() - 0.5) * spreadDeg) * (Math.PI / 180);
      const v = speed * (0.55 + Math.random() * 0.6);
      this.emit(kind, x, y, {
        vx: Math.cos(a) * v, vy: Math.sin(a) * v, g, maxLife: life * (0.8 + Math.random() * 0.4),
        size: size * (0.7 + Math.random() * 0.6), color: colors[i % colors.length],
      });
    }
  }

  update(dtMs: number): void {
    const dt = dtMs / 1000;
    for (const pool of [this.confetti, this.sparkle]) {
      for (const p of pool.items) {
        if (!p.active) continue;
        p.life -= dtMs;
        if (p.life <= 0) {
          p.active = false; // life <= 0 → immediate recycle
          continue;
        }
        p.vx *= 1 - p.drag * dt;
        p.vy = p.vy * (1 - p.drag * dt) + p.g * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vr * dt;
      }
    }
  }

  draw(ctx: CanvasRenderingContext2D, starImg: HTMLImageElement | null): void {
    for (const pool of [this.confetti, this.sparkle]) {
      for (const p of pool.items) {
        if (!p.active) continue;
        const a = Math.min(1, p.life / (p.maxLife * 0.35));
        ctx.globalAlpha = a;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        switch (p.kind) {
          case 'confetti':
            ctx.scale(1, Math.abs(Math.cos(p.rot * 1.7)) * 0.8 + 0.2);
            ctx.fillRect(-p.size / 2, -p.size / 3.4, p.size, p.size / 1.7);
            break;
          case 'star':
            if (starImg && starImg.complete && p.size > 7) ctx.drawImage(starImg, -p.size / 2, -p.size / 2, p.size, p.size);
            else fourPoint(ctx, p.size);
            break;
          case 'spark':
            ctx.globalCompositeOperation = 'lighter';
            ctx.beginPath();
            ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2);
            ctx.fill();
            ctx.globalCompositeOperation = 'source-over';
            break;
          case 'chip':
            ctx.beginPath();
            ctx.moveTo(0, -p.size / 2);
            ctx.lineTo(p.size / 2, p.size / 3);
            ctx.lineTo(-p.size / 2, p.size / 2);
            ctx.closePath();
            ctx.fill();
            break;
          case 'leaf':
            ctx.beginPath();
            ctx.ellipse(0, 0, p.size / 2, p.size / 4.5, 0, 0, Math.PI * 2);
            ctx.fill();
            break;
          default:
            ctx.beginPath();
            ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
  }

  clear(): void {
    this.confetti.releaseAll();
    this.sparkle.releaseAll();
  }
}

export function fourPoint(ctx: CanvasRenderingContext2D, s: number): void {
  const r = s / 2;
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.quadraticCurveTo(r * 0.15, -r * 0.15, r, 0);
  ctx.quadraticCurveTo(r * 0.15, r * 0.15, 0, r);
  ctx.quadraticCurveTo(-r * 0.15, r * 0.15, -r, 0);
  ctx.quadraticCurveTo(-r * 0.15, -r * 0.15, 0, -r);
  ctx.fill();
}

export interface FlyStar {
  active: boolean;
  x0: number;
  y0: number;
  cx: number;
  cy: number;
  x1: number;
  y1: number;
  t0: number;
  dur: number;
  onArrive: (() => void) | null;
}

export const newFlyStarPool = () =>
  new Pool<FlyStar>(() => ({ active: false, x0: 0, y0: 0, cx: 0, cy: 0, x1: 0, y1: 0, t0: 0, dur: 400, onArrive: null }), POOLS.FlyStarHudPool.prealloc, POOLS.FlyStarHudPool.max);
