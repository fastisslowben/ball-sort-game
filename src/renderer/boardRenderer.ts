// Canvas 2D renderer: themed background, two-layer 2D outline tubes (faint cavity behind the
// balls, thin outline wall + capsule lip in front), 13-color vector candy balls with skins / color-blind glyphs, variant
// overlays, seal effects, particles, fly-stars and camera micro-shake.
import { BALL_COLORS, DARK_THEME_TUBE_SHADE, GEOMETRY, LIGHT_THEME_BALL_OUTLINE, LIGHT_THEME_TUBE_SHADE, TIMING, type ThemeRecipe } from '../core/constants';
import { FullTubeEffectId, type BallInstance } from '../core/types';
import type { GameController } from '../systems/gameController';
import type { BoardLayout } from '../systems/layoutEngine';
import { hoverCenter, slotCenter } from '../systems/layoutEngine';
import { Assets, tinted } from './assets';
import { Easing, sampleMotion } from './motion';
import { fourPoint } from './particles';

export interface RenderSkin {
  theme: ThemeRecipe;
  themeHue: number;
  tubeTexture: number;
  tubeHue: number;
  ballStyle: number; // 0 glossy (baked) | 1 candy | 2 matte | 3 gem | 4 pearl | 5 glyph
  effect: FullTubeEffectId;
  colorblind: boolean;
  water: boolean;
}

const hexA = (hex: string, a: number) => {
  const h = hex.replace('#', '');
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

export class BoardRenderer {
  ctx: CanvasRenderingContext2D;
  dpr = 1;
  w = 0;
  h = 0;
  private tintCache = new Map<string, HTMLCanvasElement>();
  private ballCache = new Map<string, HTMLCanvasElement>();
  frameMs = 0;
  frameCount = 0;
  maxFrameMs = 0;

  constructor(public canvas: HTMLCanvasElement, private assets: Assets) {
    this.ctx = canvas.getContext('2d')!;
  }

  resize(w: number, h: number): void {
    this.dpr = Math.min(3, window.devicePixelRatio || 1);
    this.w = w;
    this.h = h;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.ballCache.clear();
  }

  drawBackground(skin: RenderSkin): void {
    const { ctx } = this;
    const th = skin.theme;
    const g = ctx.createLinearGradient(0, 0, 0, this.h);
    g.addColorStop(0, th.top);
    g.addColorStop(0.5, th.mid);
    g.addColorStop(1, th.bottom);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);
    const img = this.assets.get(th.image);
    if (img) {
      const src = tinted(img, skin.themeHue, this.tintCache, th.image);
      const iw = img.naturalWidth;
      const ih = img.naturalHeight;
      const s = Math.max(this.w / iw, this.h / ih);
      const dw = iw * s;
      const dh = ih * s;
      ctx.drawImage(src, (this.w - dw) / 2, (this.h - dh) / 2, dw, dh);
    }
    if (th.topScrim) {
      const sg = ctx.createLinearGradient(0, 0, 0, Math.min(180 / 3, this.h * 0.12) * 2);
      sg.addColorStop(0, th.topScrim);
      sg.addColorStop(1, th.topScrim.replace(/[\d.]+\)$/, '0)'));
      ctx.fillStyle = sg;
      ctx.fillRect(0, 0, this.w, this.h * 0.2);
    }
  }

  render(game: GameController, skin: RenderSkin): void {
    const t0 = performance.now();
    const { ctx } = this;
    const now = game.now();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.drawBackground(skin);
    const L = game.layoutAt(now);
    const off = game.shakeOffset(now);
    ctx.save();
    ctx.translate(off.x, off.y);
    const st = game.state;
    const targets = game.selected >= 0 ? game.validTargets(game.selected) : [];
    const selColor = game.selected >= 0 ? BALL_COLORS[st.getTopColor(game.selected)]?.center ?? '#fff' : '#fff';
    const eligible = game.shuffleMode ? new Set(st.tubes.map((_, i) => i).filter((i) => isEligible(game, i))) : null;

    // pass 1: tube back walls + target hints
    for (let i = 0; i < st.size; i++) {
      const t = L.tubes[i];
      if (!t) continue;
      ctx.save();
      this.tubeTransform(game, i, t, now);
      this.drawTubeBack(t, skin, L.D);
      if (targets.includes(i)) {
        const breath = 0.25 + 0.3 * (0.5 + 0.5 * Math.sin((now / 1000) * Math.PI * 2));
        ctx.strokeStyle = hexA(selColor, breath);
        ctx.lineWidth = Math.max(2, L.D * 0.09);
        ctx.beginPath();
        ctx.ellipse(t.cx, t.y + 1, t.w * 0.62, L.D * 0.2, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = hexA(selColor, breath * 0.12);
        tubeBodyPath(ctx, t.x, t.y, t.w, t.h, skin.tubeTexture);
        ctx.fill();
      }
      if (eligible && eligible.has(i)) {
        const b = 0.35 + 0.35 * (0.5 + 0.5 * Math.sin(now / 160));
        ctx.strokeStyle = `rgba(255,236,140,${b})`;
        ctx.lineWidth = 3;
        roundTubePath(ctx, t.x - 3, t.y - 3, t.w + 6, t.h + 6);
        ctx.stroke();
      }
      ctx.restore();
    }

    // pass 2: balls at rest (layer 0) — collected so flying balls can be drawn on top
    const flying: Array<() => void> = [];
    for (let i = 0; i < st.size; i++) {
      const t = L.tubes[i];
      if (!t) continue;
      const balls = st.tubes[i].balls;
      if (skin.water && !game.shuffleMode) this.drawWater(game, i, L, now, skin, flying);
      for (let s = 0; s < balls.length; s++) {
        const b = balls[s];
        const v = game.ballVis.get(b.id);
        let x: number;
        let y: number;
        let sx = 1;
        let sy = 1;
        let layer = 0;
        if (v?.motion && !(sampleMotion(v.motion, now).done)) {
          const m = sampleMotion(v.motion, now);
          x = m.x;
          y = m.y;
          sx = m.sx;
          sy = m.sy;
          layer = m.layer;
        } else {
          if (v?.motion) v.motion = null;
          const top = s === balls.length - 1 && game.selected === i;
          const p = top ? hoverCenter(L, i) : slotCenter(L, i, s);
          x = p.x;
          y = p.y;
          if (top) {
            y += Math.sin((now / TIMING.hoverBreathPeriod) * Math.PI * 2) * TIMING.hoverBreathAmpWU * (L.D / 1.02);
            layer = 50;
          }
        }
        if (skin.water && layer < 50) continue; // liquid drawn as layers
        const draw = () => this.drawBall(b, x, y, L.D, sx, sy, skin, v?.flipT0 ?? -1, now, st.tubes[i].curtain === true && game.tubeVis[i].curtainOpenT0 < 0);
        if (layer >= 50) flying.push(draw);
        else {
          ctx.save();
          this.tubeTransform(game, i, t, now);
          draw();
          ctx.restore();
        }
      }
    }

    // pass 3: glass front + decorations
    for (let i = 0; i < st.size; i++) {
      const t = L.tubes[i];
      if (!t) continue;
      ctx.save();
      this.tubeTransform(game, i, t, now);
      this.drawTubeFront(t, skin, L.D);
      this.drawDecor(game, i, t, L, now, skin);
      ctx.restore();
    }

    for (const f of flying) f();
    game.particles.draw(ctx, this.assets.get('icon_star'));
    this.drawFlyStars(game, now);
    ctx.restore();
    const dt = performance.now() - t0;
    this.frameMs = dt;
    this.maxFrameMs = Math.max(this.maxFrameMs * 0.995, dt);
    this.frameCount++;
  }

  private tubeTransform(game: GameController, i: number, t: BoardLayout['tubes'][number], now: number): void {
    const tv = game.tubeVis[i];
    const ctx = this.ctx;
    if (!tv) return;
    // spawn: scale 0.92 → 1.02 → 1.0, alpha 0 → 1 (360 ms)
    const sp = (now - tv.spawnT0) / TIMING.boardSpawn;
    if (sp < 1) {
      const k = Math.max(0, sp);
      const s = k < 0.6 ? 0.92 + (1.02 - 0.92) * Easing.outCubic(k / 0.6) : 1.02 - 0.02 * ((k - 0.6) / 0.4);
      ctx.globalAlpha = Math.min(1, k * 1.6);
      ctx.translate(t.cx, t.y + t.h / 2);
      ctx.scale(s, s);
      ctx.translate(-t.cx, -(t.y + t.h / 2));
    }
    // add-tube pop: 0.2 → 1.08 → 1.0 (320 ms)
    const pp = (now - tv.popT0) / TIMING.addTubePop;
    if (pp < 1) {
      const k = Math.max(0, pp);
      const s = k < 0.7 ? 0.2 + 0.88 * Easing.outCubic(k / 0.7) : 1.08 - 0.08 * ((k - 0.7) / 0.3);
      ctx.globalAlpha = Math.min(1, k * 2);
      ctx.translate(t.cx, t.y + t.h / 2);
      ctx.scale(s, s);
      ctx.translate(-t.cx, -(t.y + t.h / 2));
    }
    // invalid tap: local ±4 px horizontal shake, 40 ms per step, 160 ms, exact reset
    const se = now - tv.shakeT0;
    if (se >= 0 && se < TIMING.invalidShake) {
      const n = Math.floor(se / TIMING.invalidShakeStep);
      ctx.translate((n % 2 === 0 ? 1 : -1) * TIMING.invalidShakePx, 0);
    }
    // shuffle swing ±12°
    const sh = now - tv.shuffleT0;
    if (sh >= 0 && sh < TIMING.shuffle) {
      const k = sh / TIMING.shuffle;
      const ang = Math.sin(k * Math.PI * 6) * (1 - k) * ((TIMING.shuffleSwingDeg * Math.PI) / 180);
      ctx.translate(t.cx, t.y + t.h);
      ctx.rotate(ang);
      ctx.translate(-t.cx, -(t.y + t.h) - Math.sin(k * Math.PI) * 6);
    }
  }

  /** V2 back plate (behind balls): faint dark cavity + thin inner-edge shadow, clear middle */
  private drawTubeBack(t: BoardLayout['tubes'][number], skin: RenderSkin, _D: number): void {
    const ctx = this.ctx;
    const light = skin.theme.light;
    const style = skin.tubeTexture;
    tubeBodyPath(ctx, t.x, t.y, t.w, t.h, style);
    ctx.fillStyle = light ? LIGHT_THEME_TUBE_SHADE : DARK_THEME_TUBE_SHADE;
    ctx.fill();
    ctx.save();
    ctx.clip();
    const lw = tubeLine(t.w);
    ctx.strokeStyle = light ? 'rgba(18,36,48,0.12)' : 'rgba(6,4,24,0.22)';
    ctx.lineWidth = lw * 3;
    ctx.stroke();
    ctx.restore();
  }

  /** V2 front layer: only the clean thin outline wall + capsule lip — nothing over the balls */
  private drawTubeFront(t: BoardLayout['tubes'][number], skin: RenderSkin, _D: number): void {
    const ctx = this.ctx;
    const style = skin.tubeTexture;
    const wall = hueRotateHex(skin.theme.tubeWall, skin.tubeHue);
    const hi = hueRotateHex(skin.theme.tubeHi, skin.tubeHue);
    const lw = tubeLine(t.w);
    const r = style === 3 ? t.w * 0.28 : t.w / 2;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    tubeBodyPath(ctx, t.x, t.y, t.w, t.h, style);
    ctx.strokeStyle = wall;
    ctx.lineWidth = lw;
    ctx.stroke();
    // outer-edge highlight on the left wall
    ctx.strokeStyle = hi;
    ctx.lineWidth = Math.max(1, lw * 0.4);
    ctx.beginPath();
    ctx.moveTo(t.x - lw * 0.32, t.y + lw * 2.4);
    ctx.lineTo(t.x - lw * 0.32, t.y + t.h - r);
    ctx.stroke();
    if (style === 1) {
      // frosted: faint inner pinstripes hugging the walls (never across the balls)
      ctx.strokeStyle = hexA(skin.theme.tubeHi, 0.4);
      ctx.lineWidth = Math.max(1, lw * 0.35);
      const ins = lw * 1.6;
      ctx.beginPath();
      ctx.moveTo(t.x + ins, t.y + lw * 3);
      ctx.lineTo(t.x + ins, t.y + t.h - r);
      ctx.moveTo(t.x + t.w - ins, t.y + lw * 3);
      ctx.lineTo(t.x + t.w - ins, t.y + t.h - r);
      ctx.stroke();
    } else if (style === 2) {
      // flask: short graduation ticks on the right wall
      ctx.strokeStyle = wall;
      ctx.lineWidth = Math.max(1, lw * 0.6);
      ctx.beginPath();
      for (let k = 0; k < 4; k++) {
        const y = t.y + t.h * (0.28 + 0.14 * k);
        ctx.moveTo(t.x + t.w - lw * 2.6, y);
        ctx.lineTo(t.x + t.w, y);
      }
      ctx.stroke();
    }
    // flat capsule lip (flares 6 % each side, no perspective ellipse)
    const lips = style === 2 ? [t.y, t.y + lw * 3] : [t.y];
    for (const ly of lips) {
      const lh = Math.max(3, lw * 2.2);
      const lx = t.x - t.w * 0.06;
      const lwid = t.w * 1.12;
      capsule(ctx, lx, ly - lh / 2, lwid, lh);
      ctx.fillStyle = wall;
      ctx.fill();
      ctx.strokeStyle = hi;
      ctx.lineWidth = Math.max(1, lw * 0.45);
      ctx.beginPath();
      ctx.moveTo(lx + lh * 0.5, ly - lh / 2 + lw * 0.35);
      ctx.lineTo(lx + lwid - lh * 0.5, ly - lh / 2 + lw * 0.35);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawDecor(game: GameController, i: number, t: BoardLayout['tubes'][number], L: BoardLayout, now: number, skin: RenderSkin): void {
    const ctx = this.ctx;
    const tv = game.tubeVis[i];
    const tube = game.state.tubes[i];
    const D = L.D;
    const wu = D / 1.02;
    // full glow pulse (467 ms)
    const ge = now - tv.glowT0;
    if (ge >= 0 && ge < TIMING.pipeFullGlow) {
      const k = ge / TIMING.pipeFullGlow;
      const a = Math.sin(k * Math.PI) * 0.8;
      const c = BALL_COLORS[tube.balls[0]?.color ?? 1]?.highlight ?? '#fff';
      ctx.save();
      ctx.shadowColor = c;
      ctx.shadowBlur = D * 0.8 * a;
      ctx.strokeStyle = hexA(c, a);
      ctx.lineWidth = D * 0.12;
      roundTubePath(ctx, t.x, t.y, t.w, t.h);
      ctx.stroke();
      ctx.restore();
    }
    // seal: cork (500 ms drop from +1.4 WU, contact at 72 %) / candle (260 ms fade + flame)
    if (tv.sealed && skin.effect !== FullTubeEffectId.None) {
      const e = now - tv.sealT0;
      if (skin.effect === FullTubeEffectId.Stopper) {
        const img = this.assets.get('deco_cork');
        const cw = t.w * 0.9;
        const ch = img ? (cw * img.naturalHeight) / img.naturalWidth : cw;
        const seatY = t.y - ch * 0.42;
        let y = seatY;
        let sy = 1;
        if (e >= 0 && e < TIMING.corkAppear) {
          const k = e / TIMING.corkAppear;
          if (k < 0.72) y = seatY - 1.4 * wu * (1 - Easing.inQuad(k / 0.72));
          else {
            const r = (k - 0.72) / 0.28;
            y = seatY - Math.sin(r * Math.PI) * D * 0.08;
            sy = 1 - Math.sin(r * Math.PI) * 0.06;
          }
          ctx.globalAlpha = Math.min(1, k * 4);
        }
        if (img) ctx.drawImage(img, t.cx - cw / 2, y, cw, ch * sy);
        ctx.globalAlpha = 1;
      } else {
        const img = this.assets.get('deco_candle');
        const ch = D * 1.6;
        const cw = img ? (ch * img.naturalWidth) / img.naturalHeight : ch * 0.3;
        const a = e < 0 ? 1 : Math.min(1, e / TIMING.candleFadeIn);
        ctx.globalAlpha = a;
        const y = t.y - ch + 0.25 * wu;
        if (img) ctx.drawImage(img, t.cx - cw / 2, y, cw, ch);
        if (e > 360 || e < 0) {
          const fl = 0.75 + 0.25 * Math.sin(now / 70 + i);
          const gr = ctx.createRadialGradient(t.cx, y + ch * 0.06, 0, t.cx, y + ch * 0.06, D * 0.7 * fl);
          gr.addColorStop(0, 'rgba(255,214,120,0.55)');
          gr.addColorStop(1, 'rgba(255,170,60,0)');
          ctx.fillStyle = gr;
          ctx.beginPath();
          ctx.arc(t.cx, y + ch * 0.06, D * 0.7 * fl, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
    }
    // unseal: cork pops out (133 ms)
    const ue = now - tv.unsealT0;
    if (ue >= 0 && ue < TIMING.corkDisappear && skin.effect === FullTubeEffectId.Stopper) {
      const img = this.assets.get('deco_cork');
      const k = ue / TIMING.corkDisappear;
      const cw = t.w * 0.9;
      const ch = img ? (cw * img.naturalHeight) / img.naturalWidth : cw;
      ctx.globalAlpha = 1 - k;
      if (img) ctx.drawImage(img, t.cx - cw / 2, t.y - ch * 0.42 - k * wu * 1.2, cw, ch);
      ctx.globalAlpha = 1;
    }
    // curtain cover / open roll-up (420 ms)
    const ce = now - tv.curtainOpenT0;
    if (tube.curtain || (ce >= 0 && ce < TIMING.curtainOpen)) {
      const img = this.assets.get('deco_curtain');
      const k = tube.curtain ? 0 : ce / TIMING.curtainOpen;
      const h = (t.h + D * 0.3) * (1 - Easing.inQuad(k));
      ctx.globalAlpha = 1 - k * 0.6;
      if (img) ctx.drawImage(img, 0, 0, img.naturalWidth, img.naturalHeight * (1 - k), t.x - t.w * 0.12, t.y - D * 0.25, t.w * 1.24, h);
      else {
        ctx.fillStyle = '#8c1a2a';
        ctx.fillRect(t.x, t.y, t.w, h);
      }
      ctx.globalAlpha = 1;
    }
    // vine lock / break (480 ms)
    const ve = now - tv.vineBreakT0;
    if (tube.vine || (ve >= 0 && ve < TIMING.vineBreak)) {
      const img = this.assets.get('deco_vine');
      const k = tube.vine ? 0 : ve / TIMING.vineBreak;
      ctx.globalAlpha = 1 - k;
      if (img) {
        const split = k * D * 0.8;
        ctx.drawImage(img, 0, 0, img.naturalWidth / 2, img.naturalHeight, t.x - t.w * 0.25 - split, t.y - D * 0.2 + split, t.w * 0.75, t.h + D * 0.3);
        ctx.drawImage(img, img.naturalWidth / 2, 0, img.naturalWidth / 2, img.naturalHeight, t.cx + split * 0.5 - t.w * 0.0, t.y - D * 0.2 + split * 1.3, t.w * 0.75, t.h + D * 0.3);
      }
      ctx.globalAlpha = 1;
    }
    // limit-out mouth vine with remaining counter (4 peel stages)
    if (tube.limitOut !== undefined) {
      const img = this.assets.get('deco_vine');
      const left = tube.limitOut;
      const pe = now - tv.limitPeelT0;
      const stageDur = TIMING.limitVine[Math.max(0, Math.min(3, 4 - Math.max(left, 1)))];
      const peel = pe >= 0 && pe < stageDur ? 1 - pe / stageDur : 0;
      if (left > 0 || peel > 0) {
        ctx.save();
        ctx.globalAlpha = left > 0 ? 0.95 : peel;
        const bandH = D * (0.35 + 0.12 * left);
        if (img) ctx.drawImage(img, 0, img.naturalHeight * 0.3, img.naturalWidth, img.naturalHeight * 0.25, t.x - t.w * 0.1, t.y - D * 0.1 - peel * D * 0.3, t.w * 1.2, bandH);
        ctx.restore();
      }
      // counter badge
      const r = Math.max(8, D * 0.26);
      ctx.fillStyle = left > 0 ? '#3C7A2E' : '#7A2E2E';
      ctx.beginPath();
      ctx.arc(t.x + t.w, t.y - D * 0.05, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#E9F7C9';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `800 ${Math.round(r * 1.2)}px ui-rounded, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(Math.max(0, left)), t.x + t.w, t.y - D * 0.05 + 1);
    }
    // magnet portal swirl (220 ms) at involved tubes
    const me = now - tv.magnetPortalT0;
    if (me >= 0 && me < TIMING.magnetPortal + TIMING.magnetTeleport) {
      const k = me / (TIMING.magnetPortal + TIMING.magnetTeleport);
      ctx.save();
      ctx.translate(t.cx, t.y - D * 0.1);
      ctx.rotate(me / 60);
      ctx.globalAlpha = Math.sin(k * Math.PI);
      const gr = ctx.createRadialGradient(0, 0, 2, 0, 0, D * 0.9);
      gr.addColorStop(0, 'rgba(255,230,140,0.9)');
      gr.addColorStop(0.5, 'rgba(160,90,255,0.6)');
      gr.addColorStop(1, 'rgba(120,60,220,0)');
      ctx.fillStyle = gr;
      ctx.beginPath();
      ctx.ellipse(0, 0, D * 0.9, D * 0.35, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  /** liquid skin: same-color neighbors merge into one liquid layer */
  private drawWater(game: GameController, i: number, L: BoardLayout, now: number, skin: RenderSkin, _flying: Array<() => void>): void {
    const ctx = this.ctx;
    const t = L.tubes[i];
    const balls = game.state.tubes[i].balls;
    const D = L.D;
    ctx.save();
    roundTubePath(ctx, t.x + D * 0.06, t.y, t.w - D * 0.12, t.h - D * 0.05);
    ctx.clip();
    let s = 0;
    while (s < balls.length) {
      const v = game.ballVis.get(balls[s].id);
      if (v?.motion && !sampleMotion(v.motion, now).done && sampleMotion(v.motion, now).layer >= 50) {
        s++;
        continue;
      }
      let e = s;
      while (e + 1 < balls.length && balls[e + 1].color === balls[s].color && !balls[e + 1].hidden && !balls[s].hidden) e++;
      const bottom = slotCenter(L, i, s).y + D * 0.52 + (s === 0 ? D * 0.2 : 0);
      const top = slotCenter(L, i, e).y - D * 0.52;
      const b = balls[s];
      const def = BALL_COLORS[b.color];
      const g = ctx.createLinearGradient(t.x, 0, t.x + t.w, 0);
      if (b.hidden) {
        g.addColorStop(0, '#3a3f4a');
        g.addColorStop(1, '#22262e');
      } else {
        g.addColorStop(0, def.highlight);
        g.addColorStop(0.45, def.center);
        g.addColorStop(1, def.rim);
      }
      ctx.fillStyle = g;
      const wave = Math.sin(now / 300 + i + s) * D * 0.04;
      ctx.beginPath();
      ctx.moveTo(t.x, bottom);
      ctx.lineTo(t.x, top + wave);
      ctx.quadraticCurveTo(t.cx, top - wave * 2, t.x + t.w, top + wave);
      ctx.lineTo(t.x + t.w, bottom);
      ctx.closePath();
      ctx.fill();
      if (b.hidden || skin.colorblind) {
        ctx.fillStyle = b.hidden ? '#fff' : 'rgba(255,255,255,0.85)';
        ctx.font = `800 ${Math.round(D * 0.5)}px ui-rounded, system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(b.hidden ? '?' : def.glyph, t.cx, (top + bottom) / 2);
      }
      s = e + 1;
    }
    ctx.restore();
  }

  drawBall(b: BallInstance, x: number, y: number, D: number, sx: number, sy: number, skin: RenderSkin, flipT0: number, now: number, underCurtain = false): void {
    if (underCurtain) return;
    const ctx = this.ctx;
    let showHidden = !!b.hidden;
    let fx = 1;
    if (flipT0 >= 0) {
      const e = now - flipT0;
      if (e >= 0 && e < TIMING.questionFlip) {
        const k = e / TIMING.questionFlip;
        fx = Math.abs(Math.cos(k * Math.PI));
        // first half shows the old face
        if (k < 0.5) showHidden = !b.hidden;
      }
    }
    const r = D / 2;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(sx * fx, sy);
    if (skin.water) {
      // liquid droplet while flying
      const def = BALL_COLORS[b.color];
      ctx.fillStyle = showHidden ? '#3a3f4a' : def.center;
      ctx.beginPath();
      ctx.moveTo(0, -r * 1.1);
      ctx.bezierCurveTo(r * 0.9, -r * 0.2, r * 0.8, r, 0, r);
      ctx.bezierCurveTo(-r * 0.8, r, -r * 0.9, -r * 0.2, 0, -r * 1.1);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.beginPath();
      ctx.ellipse(-r * 0.3, -r * 0.1, r * 0.15, r * 0.3, -0.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }
    if (showHidden) {
      const q = this.assets.get('ov_question');
      if (q) ctx.drawImage(q, -r, -r, D, D);
      else {
        ctx.fillStyle = '#444b57';
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      const spr = this.ballSprite(b.color, skin.ballStyle, Math.round(D * this.dpr));
      ctx.drawImage(spr, -r, -r, D, D);
      if (skin.theme.light) {
        ctx.strokeStyle = LIGHT_THEME_BALL_OUTLINE;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(0, 0, r - 0.5, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (skin.colorblind || skin.ballStyle === 5) this.drawGlyph(b.color, r);
    }
    if (b.ice && b.ice > 0) {
      const ov = this.assets.get(b.ice >= 2 ? 'ov_ice2' : 'ov_ice1');
      ctx.globalAlpha = 0.78;
      if (ov) ctx.drawImage(ov, -r * 1.06, -r * 1.06, D * 1.06, D * 1.06);
      ctx.globalAlpha = 1;
    }
    if (b.magnet) {
      const ov = this.assets.get('ov_magnet');
      ctx.rotate(now / 600);
      if (ov) ctx.drawImage(ov, -r * 1.25, -r * 1.25, D * 1.25, D * 1.25);
    }
    ctx.restore();
  }

  private drawGlyph(color: number, r: number): void {
    const def = BALL_COLORS[color];
    if (!def?.glyph) return;
    const ctx = this.ctx;
    ctx.font = `900 ${Math.round(r * 1.05)}px ui-rounded, "Segoe UI Symbol", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = Math.max(1.5, r * 0.12);
    ctx.strokeStyle = 'rgba(20,16,40,0.75)';
    ctx.strokeText(def.glyph, 0, r * 0.04);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(def.glyph, 0, r * 0.04);
  }

  /** cached per-(style,color,size) ball sprite; style 0 uses the baked original sprite */
  ballSprite(color: number, style: number, px: number): CanvasImageSource {
    const key = `${style}:${color}:${px}`;
    const hit = this.ballCache.get(key);
    if (hit) return hit;
    const def = BALL_COLORS[color] ?? BALL_COLORS[1];
    const c = document.createElement('canvas');
    c.width = c.height = Math.max(8, px);
    const g = c.getContext('2d')!;
    const R = c.width / 2;
    const baked = this.assets.get(def.key);
    if (style === 0 && baked) {
      g.drawImage(baked, 0, 0, c.width, c.height);
    } else {
      // procedural skins from the same HEX truth table — never darker than center HEX
      const rg = g.createRadialGradient(R * 0.8, R * 0.7, R * 0.1, R, R * 1.1, R * 1.05);
      rg.addColorStop(0, style === 2 ? def.center : def.highlight);
      rg.addColorStop(0.5, def.center);
      rg.addColorStop(1, def.rim);
      g.fillStyle = rg;
      g.beginPath();
      g.arc(R, R, R * 0.98, 0, Math.PI * 2);
      g.fill();
      if (style === 3) {
        g.strokeStyle = 'rgba(255,255,255,0.35)';
        g.lineWidth = Math.max(1, R * 0.05);
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * Math.PI * 2;
          g.beginPath();
          g.moveTo(R, R);
          g.lineTo(R + Math.cos(a) * R * 0.95, R + Math.sin(a) * R * 0.95);
          g.stroke();
        }
      }
      if (style === 4) {
        g.strokeStyle = hexA(def.rim, 0.9);
        g.lineWidth = R * 0.12;
        g.beginPath();
        g.arc(R, R, R * 0.7, 0, Math.PI * 2);
        g.stroke();
      }
      // lower self-lit rim crescent
      g.strokeStyle = hexA(def.rim, 0.78);
      g.lineWidth = R * 0.12;
      g.lineCap = 'round';
      g.beginPath();
      g.arc(R, R, R * 0.84, Math.PI * 0.22, Math.PI * 0.78);
      g.stroke();
      if (style !== 2) {
        // crisp double highlight at 10:30
        g.strokeStyle = style === 1 ? 'rgba(255,255,255,0.92)' : 'rgba(255,255,255,0.7)';
        g.lineWidth = R * 0.26;
        g.beginPath();
        g.arc(R, R, R * 0.68, (208 * Math.PI) / 180, (238 * Math.PI) / 180);
        g.stroke();
        g.fillStyle = g.strokeStyle;
        g.beginPath();
        g.arc(R + Math.cos((190 * Math.PI) / 180) * R * 0.68 - R * 0.04, R + Math.sin((190 * Math.PI) / 180) * R * 0.68 + R * 0.07, R * 0.06, 0, Math.PI * 2);
        g.fill();
      }
    }
    this.ballCache.set(key, c);
    return c;
  }

  private drawFlyStars(game: GameController, now: number): void {
    const img = this.assets.get('icon_star');
    const ctx = this.ctx;
    for (const s of game.flyStars.items) {
      if (!s.active || now < s.t0) continue;
      const k = Math.min(1, (now - s.t0) / s.dur);
      const t = Easing.inCubic(k);
      const u = 1 - t;
      const x = u * u * s.x0 + 2 * u * t * s.cx + t * t * s.x1;
      const y = u * u * s.y0 + 2 * u * t * s.cy + t * t * s.y1;
      const size = 26 - 8 * k;
      if (img) ctx.drawImage(img, x - size / 2, y - size / 2, size, size);
      else {
        ctx.fillStyle = '#FFD84A';
        ctx.save();
        ctx.translate(x, y);
        fourPoint(ctx, size);
        ctx.restore();
      }
    }
  }
}

function isEligible(game: GameController, i: number): boolean {
  const st = game.state;
  const t = st.tubes[i];
  if (!t || t.balls.length === 0 || st.isComplete(i) || t.curtain || t.vine) return false;
  return new Set(t.balls.filter((b) => !((b.ice ?? 0) > 0)).map((b) => b.color)).size >= 2;
}

export function roundTubePath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  const r = w / 2;
  const lip = Math.min(4, w * 0.08);
  ctx.beginPath();
  ctx.moveTo(x, y + lip);
  ctx.quadraticCurveTo(x, y, x + lip, y);
  ctx.lineTo(x + w - lip, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + lip);
  ctx.lineTo(x + w, y + h - r);
  ctx.arc(x + r, y + h - r, r, 0, Math.PI);
  ctx.closePath();
}

/** body path for the 4 tube skins: 0-2 U-bottom, 3 (pillar) flat bottom with soft corners */
export function tubeBodyPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, style: number): void {
  if (style !== 3) {
    const r = w / 2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y + h - r);
    ctx.arc(x + r, y + h - r, r, Math.PI, 0, true);
    ctx.lineTo(x + w, y);
    return;
  }
  const r = w * 0.28;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x, y + h - r);
  ctx.quadraticCurveTo(x, y + h, x + r, y + h);
  ctx.lineTo(x + w - r, y + h);
  ctx.quadraticCurveTo(x + w, y + h, x + w, y + h - r);
  ctx.lineTo(x + w, y);
}

/** outline wall width: ~3.2 % of the tube's drawn width (128 px → ~4 px) */
export function tubeLine(w: number): number {
  return Math.max(1.6, w * 0.034);
}

function capsule(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  const r = h / 2;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arc(x + w - r, y + r, r, -Math.PI / 2, Math.PI / 2);
  ctx.lineTo(x + r, y + h);
  ctx.arc(x + r, y + r, r, Math.PI / 2, (Math.PI * 3) / 2);
  ctx.closePath();
}

/** hue-rotate a hex color (tube skin tint) without canvas filters */
export function hueRotateHex(hex: string, deg: number): string {
  if (!deg) return hex;
  const n = parseInt(hex.replace('#', ''), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const m = [
    0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928,
    0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.14, 0.072 - c * 0.072 - s * 0.283,
    0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072,
  ];
  const cl = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return `rgb(${cl(m[0] * r + m[1] * g + m[2] * b)},${cl(m[3] * r + m[4] * g + m[5] * b)},${cl(m[6] * r + m[7] * g + m[8] * b)})`;
}


export const GEOM_REF = GEOMETRY;
