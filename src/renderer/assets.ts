// Image asset registry (all original, generated in-house — see tools/art_specs.txt).
import { BALL_COLORS } from '../core/constants';

export const IMG_BASE = './assets/img/';

export const IMAGE_KEYS = [
  'bg_midnight', 'bg_charcoal', 'bg_mint', 'bg_ocean', 'bg_sunset', 'bg_aurora',
  'tube_crystal', 'tube_frosted', 'tube_flask', 'tube_pillar',
  'ball_shade', 'ov_question', 'ov_ice1', 'ov_ice2', 'ov_magnet', 'ov_cookie',
  'deco_cork', 'deco_candle', 'deco_vine', 'deco_curtain', 'deco_chest', 'deco_crown',
  'icon_undo', 'icon_shuffle', 'icon_addtube', 'icon_skip', 'icon_settings', 'icon_restart', 'icon_coin', 'icon_star',
  'icon_ad', 'icon_home', 'icon_wheel', 'icon_calendar', 'icon_trophy', 'icon_palette', 'logo',
  ...BALL_COLORS.filter((c) => c.id > 0).map((c) => c.key),
] as const;

export const TUBE_TEXTURES = ['tube_crystal', 'tube_frosted', 'tube_flask', 'tube_pillar'];

export function imgUrl(key: string): string {
  return `${IMG_BASE}${key}.${key.startsWith('bg_') ? 'webp' : 'png'}`;
}

export class Assets {
  images = new Map<string, HTMLImageElement>();
  failed: string[] = [];

  load(onProgress?: (p: number) => void): Promise<void> {
    let done = 0;
    const keys = IMAGE_KEYS as readonly string[];
    return Promise.all(
      keys.map(
        (k) =>
          new Promise<void>((resolve) => {
            const img = new Image();
            img.decoding = 'async';
            img.onload = () => {
              this.images.set(k, img);
              onProgress?.(++done / keys.length);
              resolve();
            };
            img.onerror = () => {
              this.failed.push(k);
              onProgress?.(++done / keys.length);
              resolve();
            };
            img.src = imgUrl(k);
          }),
      ),
    ).then(() => undefined);
  }

  get(k: string): HTMLImageElement | null {
    return this.images.get(k) ?? null;
  }
}

/** cached hue-rotated / tinted copies (theme + tube skin variants) */
export function tinted(src: HTMLImageElement, hue: number, cache: Map<string, HTMLCanvasElement>, key: string): CanvasImageSource {
  if (!hue) return src;
  const ck = `${key}:${hue}`;
  const hit = cache.get(ck);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = src.naturalWidth;
  c.height = src.naturalHeight;
  const ctx = c.getContext('2d')!;
  if ('filter' in ctx) ctx.filter = `hue-rotate(${hue}deg)`;
  ctx.drawImage(src, 0, 0);
  cache.set(ck, c);
  return c;
}
