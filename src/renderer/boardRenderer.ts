import {
  BALL_COLOR_MAP,
  THEME_BACKGROUNDS,
  TIMING,
} from '../core/constants';
import {
  BallInstance,
  FullTubeEffectId,
  SaveData,
  TubeGeometry,
} from '../core/types';
import { GameController } from '../systems/gameController';
import { getBallSlotY } from '../systems/layoutEngine';
import { AssetLoader } from './assetLoader';

/**
 * HiDPI Canvas 2D Board Renderer:
 * - Dual-layer glass tube rendering (back frosted cavity behind balls + front specular highlight layer in front)
 * - Light-theme contrast compensation (dark cavity tint + subtle ball outline for yellow/pink balls per design_spec 3.3)
 * - Colorblind geometric glyph overlays
 * - Cork stopper (500ms drop-in / 133ms pop-off), Birthday candle (260ms fade + flickering flame)
 * - 7 variant visuals (Question flip, Velvet Curtain roll-up, Ice Crystal layers, Vine Lock, 4-stage LimitOut, Magnet ring, Fortune Cookie badge)
 * - Lv1 FTUE animated guide hand arrow
 */
export class BoardRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private assets: AssetLoader;
  private timeMs = 0;

  constructor(canvas: HTMLCanvasElement, assets: AssetLoader) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
    this.assets = assets;
  }

  public resize(vw: number, vh: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(vw * dpr);
    this.canvas.height = Math.round(vh * dpr);
    this.canvas.style.width = `${vw}px`;
    this.canvas.style.height = `${vh}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  public render(
    controller: GameController,
    save: SaveData,
    dtMs: number,
    isHomeView: boolean
  ): void {
    this.timeMs += dtMs;
    const ctx = this.ctx;
    const vw = controller.layout.viewportWidth;
    const vh = controller.layout.viewportHeight;

    ctx.clearRect(0, 0, vw, vh);
    if (isHomeView) return;

    const theme =
      THEME_BACKGROUNDS.find((t) => t.id === save.selectedThemeBg) ?? THEME_BACKGROUNDS[0];
    const isLightTheme = theme.polarity === 'light';
    const flyingIds = controller.getFlyingBallIds();

    // Compute valid targets when a source tube is selected (Node 4)
    const validTargets = new Set<number>();
    let consecutiveRun = 0;
    if (controller.selectedTube !== null && !controller.shuffleSelectionMode) {
      consecutiveRun = controller.board.countTopSameMovable(controller.selectedTube);
      for (let i = 0; i < controller.board.getTubeCount(); i++) {
        if (i !== controller.selectedTube && controller.board.canImport(controller.selectedTube, i)) {
          validTargets.add(i);
        }
      }
    }

    const eligibleShuffle = controller.shuffleSelectionMode
      ? new Set(controller.getEligibleShuffleTubes())
      : null;

    ctx.save();
    // Apply bounded camera micro-shake
    ctx.translate(0, controller.vfx.cameraShakeOffsetY);

    // Shuffle Selection Dim Scrim (design_spec 2.3 light scrim 0.45)
    if (controller.shuffleSelectionMode) {
      ctx.fillStyle = 'rgba(10, 8, 30, 0.45)';
      ctx.fillRect(0, 0, vw, vh);
    }

    // Pass 1: Back Glass Tube Cavities + Balls Inside + Front Glass Tube Highlights
    for (let i = 0; i < controller.layout.tubes.length; i++) {
      const tg = controller.layout.tubes[i];
      const tube = controller.board.getTube(i);
      const ta = controller.tubeAnims[i];
      if (!tube || !ta) continue;

      ctx.save();

      // Spawn entrance animation (360ms staggered by 18ms)
      if (controller.spawnAnimActive) {
        const localT = Math.max(
          0,
          Math.min(1, (controller.spawnAnimElapsedMs - i * TIMING.BOARD_SPAWN_TUBE_STAGGER_MS) / TIMING.BOARD_SPAWN_TUBE_MS)
        );
        const sc = 0.92 + 0.08 * easeOutBack(localT);
        ctx.globalAlpha = Math.min(1, localT * 1.4);
        ctx.translate(tg.x, tg.y);
        ctx.scale(sc, sc);
        ctx.translate(-tg.x, -tg.y);
      }

      // AddTube pop-in bounce
      if (ta.addBounceActive) {
        const t = Math.min(1, ta.addBounceElapsedMs / TIMING.ADD_TUBE_TOTAL_MS);
        const sc = 0.25 + 0.75 * easeOutBack(t);
        ctx.globalAlpha = Math.min(1, t * 1.6);
        ctx.translate(tg.x, tg.y);
        ctx.scale(sc, sc);
        ctx.translate(-tg.x, -tg.y);
      }

      // Invalid tap local horizontal shake (±4px, 160ms)
      if (ta.shakeDurationMs > 0) {
        const p = ta.shakeElapsedMs / ta.shakeDurationMs;
        const dx = Math.sin(p * Math.PI * 4) * 4 * (1 - p);
        ctx.translate(dx, 0);
      }

      // Shuffle wiggle (±12 deg, 883ms)
      if (ta.shuffleActive) {
        const p = Math.min(1, ta.shuffleElapsedMs / TIMING.SHUFFLE_MS);
        const angle = Math.sin(p * Math.PI * 6) * (12 * Math.PI / 180) * (1 - p * 0.35);
        ctx.translate(tg.x, tg.y);
        ctx.rotate(angle);
        ctx.translate(-tg.x, -tg.y);
      }

      // Shuffle selection mode dimming of ineligible tubes
      if (eligibleShuffle && !eligibleShuffle.has(i)) {
        ctx.globalAlpha *= 0.38;
      } else if (eligibleShuffle && eligibleShuffle.has(i)) {
        const pulse = 1 + Math.sin(this.timeMs * 0.008) * 0.03;
        ctx.translate(tg.x, tg.y);
        ctx.scale(pulse, pulse);
        ctx.translate(-tg.x, -tg.y);
      }

      // Extreme fallback 1.06x selected tube gentle highlight
      const isSelected = controller.selectedTube === i;
      if (isSelected && controller.layout.extremeFallbackApplied) {
        ctx.translate(tg.x, tg.y);
        ctx.scale(1.06, 1.06);
        ctx.translate(-tg.x, -tg.y);
      }

      // Valid target breathing glow ring (Node 4)
      if (validTargets.has(i)) {
        const selColor = BALL_COLOR_MAP.get(controller.board.getTopColor(controller.selectedTube!))?.hex ?? '#FFFFFF';
        const alpha = 0.25 + 0.30 * (0.5 + 0.5 * Math.sin(this.timeMs * 0.0063));
        ctx.save();
        ctx.strokeStyle = selColor;
        ctx.globalAlpha = alpha;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.ellipse(tg.x, tg.topY + 2, tg.width * 0.56, tg.ballDiameter * 0.22, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Full-pipe pulse aura (467ms)
      if (ta.fullPulseElapsedMs > 0) {
        const p = ta.fullPulseElapsedMs / TIMING.FULL_PIPE_PULSE_MS;
        ctx.save();
        ctx.strokeStyle = '#FFF5B8';
        ctx.globalAlpha = p * 0.7;
        ctx.lineWidth = 5;
        drawRoundedTubePath(ctx, tg.x - tg.width / 2 - 3, tg.topY - 3, tg.width + 6, tg.height + 6);
        ctx.stroke();
        ctx.restore();
      }

      // Layer A: Tube Back Cavity (recessed container L2)
      this.drawTubeBack(ctx, tg, theme.tubeWallHex, isLightTheme, isSelected);

      // Layer B: Balls inside this tube (skip flying balls & currently lifted top ball)
      const liftedTopIdx = isSelected ? tube.balls.length - 1 : -1;
      for (let s = 0; s < tube.balls.length; s++) {
        const b = tube.balls[s];
        if (flyingIds.has(b.id)) continue;
        if (s === liftedTopIdx) continue;
        if (
          controller.cancelDropAnim &&
          controller.cancelDropAnim.tubeIndex === i &&
          controller.cancelDropAnim.ball.id === b.id
        ) {
          continue;
        }

        let by = getBallSlotY(tg, s);
        let bx = tg.x;

        // Shuffle spiral agitation visual
        if (ta.shuffleActive && b.iceLayers === 0) {
          const p = ta.shuffleElapsedMs / TIMING.SHUFFLE_MS;
          bx += Math.sin(p * Math.PI * 10 + s * 1.5) * (tg.ballDiameter * 0.16);
          by += Math.cos(p * Math.PI * 8 + s * 1.2) * (tg.ballDiameter * 0.12);
        }

        // Consecutive same-color subtle highlight on source tube (Node 3)
        const inConsecutiveGroup =
          isSelected &&
          consecutiveRun >= 2 &&
          s >= tube.balls.length - consecutiveRun &&
          s < liftedTopIdx;

        this.drawBall(ctx, b, bx, by, tg.ballDiameter, save, isLightTheme, controller, {
          glowHighlight: inConsecutiveGroup,
        });
      }

      // Layer C: Front Specular Glass Tube Overlay (original generated tube texture!)
      this.drawTubeFront(ctx, tg, save.selectedTubeSkin, theme.tubeWallHex, isLightTheme, isSelected);

      // Layer D: Obstacles & Completion Props (Cork, Candle, Vine, Curtain, LimitOut)
      this.drawTubeOverlays(ctx, tg, tube, ta, save);

      // Consecutive xK preview badge outside rim if k >= 2 (Node 3)
      if (isSelected && consecutiveRun >= 2) {
        const badgeX = tg.x + tg.width * 0.56;
        const badgeY = tg.topY - tg.ballDiameter * 0.22;
        ctx.save();
        ctx.fillStyle = '#634FC6';
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(badgeX, badgeY, 12, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = '800 11px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`×${consecutiveRun}`, badgeX, badgeY + 0.5);
        ctx.restore();
      }

      ctx.restore();
    }

    // Pass 2: Cancel-Drop Ball Animation (Order = 45)
    if (controller.cancelDropAnim) {
      const cd = controller.cancelDropAnim;
      const tg = controller.layout.tubes[cd.tubeIndex];
      if (tg) {
        const t = Math.min(1, cd.elapsedMs / cd.durationMs);
        const eased = t * t; // EaseInQuad
        const targetY = getBallSlotY(tg, cd.slotIndex);
        const y = tg.liftY + (targetY - tg.liftY) * eased;
        const squash = t > 0.85 ? 1 - (t - 0.85) * 0.4 : 1;
        this.drawBall(ctx, cd.ball, tg.x, y, tg.ballDiameter, save, isLightTheme, controller, {
          scaleX: 2 - squash,
          scaleY: squash,
        });
      }
    }

    // Pass 3: Selected Lifted Ball (Order = 50, gentle breathing hover ±3px)
    if (controller.selectedTube !== null) {
      const idx = controller.selectedTube;
      const tg = controller.layout.tubes[idx];
      const top = controller.board.getTopBall(idx);
      if (tg && top && !flyingIds.has(top.id)) {
        const t = easeOutCubic(controller.selectAnimProgress);
        const slotY = getBallSlotY(tg, controller.board.getCount(idx) - 1);
        const hover = controller.selectAnimProgress >= 1 ? Math.sin(this.timeMs * 0.0045) * 2.5 : 0;
        const y = slotY + (tg.liftY - slotY) * t + hover;
        // Brief stretch on lift takeoff (first 40ms)
        const stretch = controller.selectAnimProgress < 0.4 ? 1 + (0.4 - controller.selectAnimProgress) * 0.18 : 1;
        this.drawBall(ctx, top, tg.x, y, tg.ballDiameter, save, isLightTheme, controller, {
          scaleX: 2 - stretch,
          scaleY: stretch,
          glowHighlight: true,
        });
      }
    }

    // Pass 4: In-Flight Parabola Balls (Order = 55)
    for (const f of controller.inFlightAnims) {
      if (f.delayMs > 0) {
        // Still waiting in source slot before stagger launch
        this.drawBall(ctx, f.ball, f.startX, f.startY, controller.layout.ballDiameter, save, isLightTheme, controller);
        continue;
      }

      let x = f.endX;
      let y = f.endY;
      let scaleX = 1;
      let scaleY = 1;

      const t1 = f.liftMs;
      const t2 = t1 + f.arcMs;
      const t3 = t2 + f.dropMs;

      if (f.elapsedMs < t1 && f.liftMs > 0) {
        const p = easeOutCubic(f.elapsedMs / f.liftMs);
        x = f.startX;
        y = f.startY + (f.fromTopY - f.startY) * p;
        scaleX = 0.94;
        scaleY = 1.08;
      } else if (f.elapsedMs < t2) {
        const p = easeInOutSine((f.elapsedMs - t1) / f.arcMs);
        const ctrlX = (f.startX + f.endX) * 0.5;
        const ctrlY = Math.min(f.fromTopY, f.toTopY) - controller.layout.ballDiameter * 0.85;
        const inv = 1 - p;
        x = inv * inv * f.startX + 2 * inv * p * ctrlX + p * p * f.endX;
        y = inv * inv * f.fromTopY + 2 * inv * p * ctrlY + p * p * f.toTopY;
        if (f.isMagnet) {
          const shrink = 1 - Math.sin(p * Math.PI) * 0.35;
          scaleX = shrink;
          scaleY = shrink;
          this.drawMagnetPortal(ctx, f.startX, f.fromTopY, controller.layout.ballDiameter * 0.6);
          this.drawMagnetPortal(ctx, f.endX, f.toTopY, controller.layout.ballDiameter * 0.6);
        }
      } else if (f.elapsedMs < t3) {
        const p = (f.elapsedMs - t2) / f.dropMs;
        const eased = p * p; // EaseInQuad
        x = f.endX;
        y = f.toTopY + (f.endY - f.toTopY) * eased;
      } else {
        // 80ms landing squash & stretch bounce (1.10, 0.88 -> 0.97, 1.04 -> 1.0, 1.0)
        const bp = Math.min(1, (f.elapsedMs - t3) / f.bounceMs);
        if (bp < 0.31) {
          const k = bp / 0.31;
          scaleX = 1 + 0.10 * k;
          scaleY = 1 - 0.12 * k;
        } else if (bp < 0.69) {
          const k = (bp - 0.31) / 0.38;
          scaleX = 1.10 - 0.13 * k;
          scaleY = 0.88 + 0.16 * k;
        } else {
          const k = (bp - 0.69) / 0.31;
          scaleX = 0.97 + 0.03 * k;
          scaleY = 1.04 - 0.04 * k;
        }
      }

      this.drawBall(ctx, f.ball, x, y, controller.layout.ballDiameter, save, isLightTheme, controller, {
        scaleX,
        scaleY,
      });
    }

    // Pass 5: Lv1 Interactive FTUE Guide Hand (vfx_spec 8)
    if (
      controller.levelConfig?.levelId === 1 &&
      controller.startedSteps === 0 &&
      !controller.isLevelFinished &&
      controller.layout.tubes.length === 2
    ) {
      const targetIdx = controller.selectedTube === null ? 1 : 0;
      const tg = controller.layout.tubes[targetIdx];
      this.drawTutorialHand(ctx, tg.x, tg.bottomY + 18, controller.selectedTube === null ? 'Tap here' : 'Drop here');
    }

    // Pass 6: Particles, Flying Stars & Praise Banner
    controller.vfx.render(ctx, vw, vh);

    ctx.restore();
  }

  private drawTubeBack(
    ctx: CanvasRenderingContext2D,
    tg: TubeGeometry,
    wallHex: string,
    isLightTheme: boolean,
    isSelected: boolean
  ): void {
    const x = tg.x - tg.width / 2;
    const y = tg.topY;
    ctx.save();
    drawRoundedTubePath(ctx, x, y, tg.width, tg.height);
    // Light theme adds subtle dark inner backing so yellow/pink balls have >= 3.5:1 contrast (design_spec 3.3)
    ctx.fillStyle = isLightTheme
      ? 'rgba(18, 28, 48, 0.18)'
      : 'rgba(255, 255, 255, 0.075)';
    ctx.fill();

    // Subtle glass rim outline
    ctx.strokeStyle = isSelected ? '#FFFFFF' : wallHex;
    ctx.globalAlpha = isSelected ? 0.9 : isLightTheme ? 0.72 : 0.55;
    ctx.lineWidth = isSelected ? 2.6 : 2.0;
    ctx.stroke();

    // Flared glass lip at top
    const lipW = tg.width + 8;
    const lipH = Math.max(6, tg.ballDiameter * 0.18);
    ctx.fillStyle = isLightTheme ? 'rgba(29, 75, 67, 0.22)' : 'rgba(255, 255, 255, 0.14)';
    ctx.beginPath();
    ctx.roundRect(tg.x - lipW / 2, y - lipH * 0.4, lipW, lipH, lipH * 0.5);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private drawTubeFront(
    ctx: CanvasRenderingContext2D,
    tg: TubeGeometry,
    tubeSkinId: string,
    _wallHex: string,
    isLightTheme: boolean,
    isSelected: boolean
  ): void {
    const tubeImg = this.assets.get(tubeSkinId) ?? this.assets.get('TUBE_DEFAULT_V3');
    ctx.save();
    if (tubeImg) {
      // Composite original generated transparent crystal glass highlights OVER the balls for true depth!
      ctx.globalAlpha = isLightTheme ? 0.52 : 0.72;
      ctx.drawImage(
        tubeImg,
        tg.x - tg.width * 0.53,
        tg.topY - tg.ballDiameter * 0.14,
        tg.width * 1.06,
        tg.height + tg.ballDiameter * 0.20
      );
    }

    // Crisp left vertical specular glass highlight stripe
    ctx.globalAlpha = isSelected ? 0.42 : 0.24;
    ctx.fillStyle = '#FFFFFF';
    const shineW = Math.max(2.5, tg.width * 0.10);
    ctx.beginPath();
    ctx.roundRect(
      tg.x - tg.width * 0.34,
      tg.topY + tg.ballDiameter * 0.22,
      shineW,
      tg.height - tg.ballDiameter * 0.58,
      shineW * 0.5
    );
    ctx.fill();
    ctx.restore();
  }

  private drawBall(
    ctx: CanvasRenderingContext2D,
    ball: BallInstance,
    cx: number,
    cy: number,
    diameter: number,
    save: SaveData,
    isLightTheme: boolean,
    controller: GameController,
    opts?: { scaleX?: number; scaleY?: number; glowHighlight?: boolean }
  ): void {
    const r = diameter * 0.5;
    let sx = opts?.scaleX ?? 1;
    const sy = opts?.scaleY ?? 1;

    // Question flip animation (ScaleX: 1 -> 0 -> 1 over 200ms)
    let showAsQuestion = ball.isHidden;
    const flip = controller.questionFlips.get(ball.id);
    if (flip) {
      const p = Math.min(1, flip.elapsedMs / flip.durationMs);
      sx *= Math.abs(Math.cos(p * Math.PI));
      if (flip.revealing) {
        showAsQuestion = p < 0.5;
      } else {
        showAsQuestion = p >= 0.5;
      }
    }

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(Math.max(0.05, sx), sy);

    // Optional consecutive/lift subtle glow
    if (opts?.glowHighlight) {
      ctx.save();
      ctx.shadowColor = '#FFFFFF';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.96, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.65)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }

    if (showAsQuestion) {
      const qImg = this.assets.get('ball_question');
      if (qImg) {
        ctx.drawImage(qImg, -r, -r, diameter, diameter);
      } else {
        ctx.fillStyle = '#3E4359';
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FFF';
        ctx.font = `900 ${Math.round(diameter * 0.55)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('?', 0, 1);
      }
    } else {
      const colorSpec = BALL_COLOR_MAP.get(ball.colorId);
      const sprite = colorSpec
        ? this.assets.getStyledBallCanvas(
            save.selectedBallSkin,
            ball.colorId,
            colorSpec.hex,
            colorSpec.highlightHex,
            colorSpec.rimHex
          )
        : null;

      if (sprite) {
        ctx.drawImage(sprite, -r, -r, diameter, diameter);
      } else {
        ctx.fillStyle = colorSpec?.hex ?? '#F67500';
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Light theme subtle dark outer contour for yellow/pink/cyan clarity (design_spec 3.3)
      if (isLightTheme) {
        ctx.strokeStyle = 'rgba(20, 28, 44, 0.34)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(0, 0, r - 0.75, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Colorblind geometric glyph overlay (design_spec 3.3)
      if (save.settings.colorblindGlyphs && colorSpec) {
        ctx.font = `900 ${Math.max(10, Math.round(diameter * 0.44))}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(15, 18, 34, 0.85)';
        ctx.strokeText(colorSpec.glyphChar, 0, 1);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(colorSpec.glyphChar, 0, 1);
      }
    }

    // Frozen ice crystal overlay
    if (ball.iceLayers > 0) {
      const iceImg = this.assets.get('prop_ice_crystal');
      ctx.save();
      ctx.globalAlpha = ball.iceLayers >= 2 ? 0.92 : 0.65;
      if (iceImg) {
        ctx.drawImage(iceImg, -r * 1.08, -r * 1.08, diameter * 1.08, diameter * 1.08);
      } else {
        ctx.fillStyle = 'rgba(170, 235, 255, 0.55)';
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
      }
      // Ice layer counter badge
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#0D3B5E';
      ctx.beginPath();
      ctx.arc(r * 0.55, -r * 0.55, Math.max(7, r * 0.34), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#E6F9FF';
      ctx.font = `800 ${Math.max(9, Math.round(r * 0.45))}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(ball.iceLayers), r * 0.55, -r * 0.55 + 0.5);
      ctx.restore();
    }

    // Magnet emblem badge
    if (ball.isMagnet) {
      const magImg = this.assets.get('prop_magnet_emblem');
      const pulse = 1 + Math.sin(this.timeMs * 0.009) * 0.1;
      ctx.save();
      ctx.scale(pulse, pulse);
      if (magImg) {
        const ms = diameter * 0.62;
        ctx.drawImage(magImg, -ms / 2, -ms / 2, ms, ms);
      }
      ctx.strokeStyle = '#F9CA09';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.92, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }

  private drawTubeOverlays(
    ctx: CanvasRenderingContext2D,
    tg: TubeGeometry,
    tube: {
      isCompleted: boolean;
      isCurtainClosed: boolean;
      vineLocks: number;
      limitOutRemaining: number | null;
      balls: BallInstance[];
    },
    ta: GameController['tubeAnims'][number],
    save: SaveData
  ): void {
    // 1. Cork Stopper or Birthday Candle on Completed Tubes
    if (ta.corkAnimState !== 'none') {
      if (save.selectedFullEffect === FullTubeEffectId.Stopper) {
        const corkImg = this.assets.get('prop_cork_stopper');
        const corkW = tg.width * 0.92;
        const corkH = corkW * 0.82;
        const eased = easeOutBack(ta.corkProgress);
        const startY = tg.topY - tg.ballDiameter * 1.45;
        const endY = tg.topY - corkH * 0.52;
        const cy = startY + (endY - startY) * eased;
        ctx.save();
        ctx.globalAlpha = Math.min(1, ta.corkProgress * 1.5);
        if (corkImg) {
          ctx.drawImage(corkImg, tg.x - corkW / 2, cy, corkW, corkH);
        }
        ctx.restore();
      } else if (save.selectedFullEffect === FullTubeEffectId.Candle && tube.isCompleted) {
        const candleImg = this.assets.get('prop_birthday_candle');
        const cw = tg.width * 0.72;
        const ch = cw * 1.25;
        const alpha = Math.min(1, ta.candleElapsedMs / TIMING.CANDLE_FADE_MS);
        const flicker = 1 + Math.sin(this.timeMs * 0.025) * 0.06;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(tg.x, tg.topY - ch * 0.25);
        ctx.scale(1, flicker);
        if (candleImg) {
          ctx.drawImage(candleImg, -cw / 2, -ch * 0.65, cw, ch);
        }
        ctx.restore();
      }
    }

    // 2. Velvet Curtain overlay (with bottom-up roll-up disappear animation)
    if (tube.isCurtainClosed || ta.curtainAnimating) {
      const curtainImg = this.assets.get('prop_velvet_curtain');
      const progress = ta.curtainAnimating
        ? Math.min(1, ta.curtainOpenElapsedMs / TIMING.CURTAIN_DISAPPEAR_MS)
        : 0;
      const visibleH = (tg.height + 10) * (1 - progress);
      if (visibleH > 2) {
        ctx.save();
        ctx.globalAlpha = 1 - progress * 0.5;
        if (curtainImg) {
          ctx.drawImage(
            curtainImg,
            tg.x - tg.width * 0.58,
            tg.topY - 6,
            tg.width * 1.16,
            visibleH
          );
        } else {
          ctx.fillStyle = '#53257A';
          ctx.fillRect(tg.x - tg.width * 0.52, tg.topY, tg.width * 1.04, visibleH);
        }
        ctx.restore();
      }
    }

    // 3. Vine Lock overlay
    if (tube.vineLocks > 0) {
      const vineImg = this.assets.get('prop_vine_lock');
      const vw = tg.width * 1.32;
      const vh = vw * 0.75;
      if (vineImg) {
        ctx.drawImage(vineImg, tg.x - vw / 2, tg.y - vh / 2, vw, vh);
      }
      // Lock badge
      ctx.save();
      ctx.fillStyle = '#146E30';
      ctx.strokeStyle = '#9BF6B0';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(tg.x, tg.y, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '800 11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(tube.vineLocks), tg.x, tg.y + 0.5);
      ctx.restore();
    }

    // 4. LimitOut 4-stage exit counter at tube neck
    if (tube.limitOutRemaining !== null) {
      const rem = tube.limitOutRemaining;
      const vineImg = this.assets.get('prop_vine_lock');
      if (vineImg && rem > 0) {
        const vw = tg.width * 1.15;
        const vh = vw * 0.42;
        ctx.save();
        ctx.globalAlpha = 0.5 + (rem / 4) * 0.5;
        ctx.drawImage(vineImg, tg.x - vw / 2, tg.topY - vh * 0.3, vw, vh);
        ctx.restore();
      }
      ctx.save();
      ctx.fillStyle = rem > 0 ? '#EBB036' : '#E84545';
      ctx.strokeStyle = '#4A2500';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(tg.x, tg.topY + 2, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = rem > 0 ? '#4A2500' : '#FFFFFF';
      ctx.font = '900 11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(rem), tg.x, tg.topY + 2.5);
      ctx.restore();
    }
  }

  private drawMagnetPortal(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(this.timeMs * 0.012);
    const g = ctx.createRadialGradient(0, 0, 2, 0, 0, r);
    g.addColorStop(0, 'rgba(249, 202, 9, 0.9)');
    g.addColorStop(0.55, 'rgba(139, 14, 247, 0.65)');
    g.addColorStop(1, 'rgba(92, 0, 178, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawTutorialHand(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    label: string
  ): void {
    const cycle = (this.timeMs % 667) / 667;
    const bounce = Math.sin(cycle * Math.PI) * 8;
    ctx.save();
    ctx.translate(x, y + bounce);
    ctx.fillStyle = '#33C25D';
    ctx.strokeStyle = '#0A5C24';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(-42, 0, 84, 28, 14);
    ctx.fill();
    ctx.stroke();
    // Upward pointer triangle
    ctx.beginPath();
    ctx.moveTo(-7, 0);
    ctx.lineTo(0, -8);
    ctx.lineTo(7, 0);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 0, 14);
    ctx.restore();
  }
}

function drawRoundedTubePath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  const r = w * 0.48;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h - r);
  ctx.arc(x + w / 2, y + h - r, w / 2, 0, Math.PI, false);
  ctx.closePath();
}

function easeOutCubic(t: number): number {
  const inv = 1 - Math.max(0, Math.min(1, t));
  return 1 - inv * inv * inv;
}

function easeInOutSine(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return -(Math.cos(Math.PI * c) - 1) / 2;
}

function easeOutBack(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(c - 1, 3) + c1 * Math.pow(c - 1, 2);
}
