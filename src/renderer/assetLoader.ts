import { BALL_COLORS, BALL_SKINS, THEME_BACKGROUNDS, TUBE_SKINS } from '../core/constants';

export const IMAGE_ASSET_MANIFEST: Record<string, string> = {
  // 6 Theme Backgrounds
  ...Object.fromEntries(THEME_BACKGROUNDS.map((t) => [t.id, t.image])),
  // 4 Glass Tube Skins
  ...Object.fromEntries(TUBE_SKINS.map((t) => [t.id, t.image])),
  // 3 Neutral Ball Material Skins
  ...Object.fromEntries(BALL_SKINS.map((b) => [b.id, b.image])),
  // 13 Calibrated Color Balls
  ...Object.fromEntries(BALL_COLORS.map((c) => [c.assetKey, `./assets/images/${c.assetKey}.png`])),
  // Question ball & 8 Props / Overlays / Home Emblem
  ball_question: './assets/images/ball_question.png',
  prop_cork_stopper: './assets/images/prop_cork_stopper.png',
  prop_birthday_candle: './assets/images/prop_birthday_candle.png',
  prop_vine_lock: './assets/images/prop_vine_lock.png',
  prop_velvet_curtain: './assets/images/prop_velvet_curtain.png',
  prop_crown_chest: './assets/images/prop_crown_chest.png',
  prop_fortune_cookie: './assets/images/prop_fortune_cookie.png',
  prop_ice_crystal: './assets/images/prop_ice_crystal.png',
  prop_magnet_emblem: './assets/images/prop_magnet_emblem.png',
  emblem_logo_tubes: './assets/images/emblem_logo_tubes.webp',
};

export class AssetLoader {
  private images = new Map<string, HTMLImageElement>();
  private tintedBalls = new Map<string, HTMLCanvasElement>();
  private loadPromise: Promise<void> | null = null;
  public failedKeys: string[] = [];

  public preloadAll(): Promise<void> {
    if (this.loadPromise) return this.loadPromise;
    const entries = Object.entries(IMAGE_ASSET_MANIFEST);
    this.loadPromise = Promise.all(
      entries.map(
        ([key, src]) =>
          new Promise<void>((resolve) => {
            const img = new Image();
            img.decoding = 'async';
            img.onload = () => {
              this.images.set(key, img);
              resolve();
            };
            img.onerror = () => {
              this.failedKeys.push(key);
              resolve();
            };
            img.src = src;
          })
      )
    ).then(() => {});
    return this.loadPromise;
  }

  public get(key: string): HTMLImageElement | null {
    const img = this.images.get(key);
    if (!img || !img.complete || img.naturalWidth === 0) return null;
    return img;
  }

  public getAllLoadedCount(): { loaded: number; total: number; failed: string[] } {
    const total = Object.keys(IMAGE_ASSET_MANIFEST).length;
    let loaded = 0;
    for (const key of Object.keys(IMAGE_ASSET_MANIFEST)) {
      if (this.get(key)) loaded++;
    }
    return { loaded, total, failed: [...this.failedKeys] };
  }

  /**
   * Return tinted offscreen canvas for Gem / Pearl / Water skins based on generated neutral sphere sprite
   */
  public getStyledBallCanvas(
    ballSkinId: string,
    colorId: number,
    baseHex: string,
    highlightHex: string,
    rimHex: string
  ): HTMLImageElement | HTMLCanvasElement | null {
    // Default glossy skin uses our pre-calibrated 13-color PNG sprites directly!
    if (ballSkinId === 'BALL_DEFAULT') {
      const colorSpec = BALL_COLORS.find((c) => c.id === colorId);
      if (colorSpec) {
        const direct = this.get(colorSpec.assetKey);
        if (direct) return direct;
      }
    }

    const cacheKey = `${ballSkinId}_${colorId}`;
    const cached = this.tintedBalls.get(cacheKey);
    if (cached) return cached;

    const baseImg = this.get(ballSkinId) ?? this.get('BALL_DEFAULT');
    if (!baseImg) return null;

    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return baseImg;

    // Draw rich spherical gradient base
    const r = size * 0.48;
    const cx = size / 2;
    const cy = size / 2;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();

    const grad = ctx.createRadialGradient(
      cx - r * 0.32,
      cy - r * 0.34,
      r * 0.08,
      cx,
      cy,
      r * 1.05
    );
    grad.addColorStop(0, highlightHex);
    grad.addColorStop(0.55, baseHex);
    grad.addColorStop(1, rimHex);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Blend original generated texture facets/sheen cleanly via hard-light / soft-light
    ctx.globalCompositeOperation = ballSkinId === 'BALL_GEM' ? 'overlay' : 'soft-light';
    ctx.globalAlpha = ballSkinId === 'BALL_GEM' ? 0.92 : 0.78;
    ctx.drawImage(baseImg, 0, 0, size, size);

    // Specular 11:00 crescent shine
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = ballSkinId === 'BALL_WATER' ? 0.75 : 0.55;
    const specGrad = ctx.createRadialGradient(
      cx - r * 0.36,
      cy - r * 0.38,
      1,
      cx - r * 0.32,
      cy - r * 0.34,
      r * 0.48
    );
    specGrad.addColorStop(0, 'rgba(255,255,255,0.95)');
    specGrad.addColorStop(0.5, 'rgba(255,255,255,0.28)');
    specGrad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = specGrad;
    ctx.fillRect(0, 0, size, size);

    // Bottom ambient bounce rim
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = rimHex;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, r - 3, Math.PI * 0.15, Math.PI * 0.85);
    ctx.stroke();

    ctx.restore();
    this.tintedBalls.set(cacheKey, canvas);
    return canvas;
  }
}
