"""Turn the original grok image_gen outputs (tools/art_raw, prompts in tools/art_specs.txt)
into game-ready assets in public/assets/img.

 - overlays / decorations / icons / logo -> chroma-keyed transparent PNG
 - V2: backgrounds, tube skins and the 13 candy balls are NOT raster-sourced any more; they are
   drawn procedurally by tools/vector_art.py (run first by this script). The legacy
   backgrounds() / tubes() / balls() helpers below are kept for reference only.
Usage: python3 tools/process_art.py
"""
import os
import numpy as np
from PIL import Image, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, 'tools', 'art_raw')
OUT = os.path.join(ROOT, 'public', 'assets', 'img')
os.makedirs(OUT, exist_ok=True)

BALLS = [
    (1, 'ball_01_orange', '#F67500', '#F9AE69', '#FE9E03'),
    (2, 'ball_02_purple', '#5C00B2', '#9F6ACE', '#8B0EF7'),
    (3, 'ball_03_green', '#008D00', '#6CBC71', '#00DD04'),
    (4, 'ball_04_red', '#BB0000', '#D86A6B', '#F70B0C'),
    (5, 'ball_05_silver', '#838383', '#9A9A9A', '#AFB0AF'),
    (6, 'ball_06_blue', '#0045B4', '#6F95D1', '#0085F4'),
    (7, 'ball_07_yellow', '#E1CB00', '#EADE69', '#F9EA1B'),
    (8, 'ball_08_cyan', '#00B3B3', '#62CDCC', '#1BF5F2'),
    (9, 'ball_09_magenta', '#9B0084', '#C170B5', '#E30BBF'),
    (10, 'ball_10_pink', '#F47DE4', '#F081E0', '#FEA5FA'),
    (11, 'ball_11_lavender', '#8885ED', '#9F9EEF', '#C8C4F6'),
    (12, 'ball_12_pine', '#00472E', '#668D82', '#009540'),
    (13, 'ball_13_brown', '#5B2409', '#A88B7D', '#9B3E0F'),
]


def hex_rgb(h):
    h = h.lstrip('#')
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], dtype=float)


def key_green(im):
    a = np.array(im.convert('RGB')).astype(float)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    spill = g - np.maximum(r, b)
    alpha = np.clip(1 - (spill - 40) / 90, 0, 1)
    g2 = np.where(spill > 0, np.maximum(r, b) + spill * 0.15, g)
    out = np.dstack([r, np.minimum(g, g2), b, alpha * 255]).astype(np.uint8)
    out[..., 3][out[..., 3] < 24] = 0
    img = Image.fromarray(out)
    return img.crop(img.getbbox())


def fit_square(img, size, pad=0.04):
    s = size * (1 - 2 * pad) / max(img.size)
    img = img.resize((max(1, round(img.width * s)), max(1, round(img.height * s))), Image.LANCZOS)
    canvas = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    canvas.paste(img, ((size - img.width) // 2, (size - img.height) // 2), img)
    return canvas


def fit_box(img, w, h):
    s = min(w / img.width, h / img.height)
    img = img.resize((max(1, round(img.width * s)), max(1, round(img.height * s))), Image.LANCZOS)
    canvas = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    canvas.paste(img, ((w - img.width) // 2, (h - img.height) // 2), img)
    return canvas


def raw(name):
    return Image.open(os.path.join(RAW, name + '.png'))


def backgrounds():
    for name in ['bg_midnight', 'bg_charcoal', 'bg_mint', 'bg_ocean', 'bg_sunset', 'bg_aurora']:
        im = raw(name).convert('RGB').resize((1080, 1920), Image.LANCZOS)
        # soften the board zone (rows 22%..80%) so nothing competes with the balls
        blur = im.filter(ImageFilter.GaussianBlur(18))
        mask = np.zeros((1920, 1080), dtype=float)
        ys = np.arange(1920)[:, None] / 1920.0
        mask[:] = np.clip(1 - np.abs(ys - 0.51) / 0.32, 0, 1) ** 0.7
        m = Image.fromarray((mask * 255).astype(np.uint8))
        im = Image.composite(blur, im, m)
        im.save(os.path.join(OUT, name + '.webp'), 'WEBP', quality=80, method=6)
        print('bg', name)


def tubes():
    for name in ['tube_crystal', 'tube_frosted', 'tube_flask', 'tube_pillar']:
        a = np.array(raw(name).convert('RGB')).astype(float)
        lum = a.max(axis=2)
        # keep rims / highlight streaks, drop the milky interior so balls stay saturated
        alpha = np.clip((lum - 45) / 170, 0, 1) ** 1.6
        rgb = np.clip(a / np.maximum(alpha[..., None], 1e-3), 0, 255)
        rgb = rgb * 0.35 + 255 * 0.65  # keep a faint tint, mostly white light
        out = np.dstack([rgb, alpha * 255]).astype(np.uint8)
        img = Image.fromarray(out)
        bbox = Image.fromarray((alpha > 0.08).astype(np.uint8) * 255).getbbox()
        img = img.crop(bbox).resize((256, 968), Image.LANCZOS)
        img.save(os.path.join(OUT, name + '.png'), optimize=True)
        print('tube', name, bbox)


def balls():
    shade = key_green(raw('ball_shade'))
    shade = fit_square(shade, 128, pad=0.0)
    s = np.array(shade).astype(float)
    alpha = s[..., 3] / 255
    lum = s[..., :3].mean(axis=2) / 255
    lo, hi = np.percentile(lum[alpha > 0.5], [3, 99.5])
    L = np.clip((lum - lo) / (hi - lo + 1e-6), 0, 1)
    yy, xx = np.mgrid[0:128, 0:128]
    cx = cy = 63.5
    r = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2) / 64
    # lower bounce-light crescent and upper-left (11 o'clock) crescent masks
    rim = np.clip((yy - cy) / 64, 0, 1) * np.clip((r - 0.55) / 0.4, 0, 1)
    hl = np.clip(1 - np.sqrt((xx - 42) ** 2 + (yy - 36) ** 2) / 30, 0, 1)
    for cid, key, c, h, rr in BALLS:
        C, H, R = hex_rgb(c), hex_rgb(h), hex_rgb(rr)
        dark = C * 0.55
        col = dark[None, None, :] * (1 - L[..., None]) + C[None, None, :] * L[..., None]
        col = col * (1 - 0.55 * rim[..., None]) + R[None, None, :] * (0.55 * rim[..., None])
        col = col * (1 - 0.75 * hl[..., None]) + H[None, None, :] * (0.75 * hl[..., None])
        spec = np.clip((L - 0.93) / 0.07, 0, 1) * hl
        col = col * (1 - spec[..., None]) + 255 * spec[..., None]
        out = np.dstack([np.clip(col, 0, 255), alpha * 255]).astype(np.uint8)
        Image.fromarray(out).save(os.path.join(OUT, key + '.png'), optimize=True)
    # neutral shading map (used by procedural skins)
    shade.save(os.path.join(OUT, 'ball_shade.png'), optimize=True)
    print('balls baked')


def keyed():
    squares = {
        'ov_question': 128, 'ov_ice1': 128, 'ov_ice2': 128, 'ov_magnet': 128, 'ov_cookie': 128,
        'deco_cork': 256, 'deco_candle': 256, 'deco_chest': 256, 'deco_crown': 256,
        'icon_undo': 128, 'icon_shuffle': 128, 'icon_addtube': 128, 'icon_skip': 128, 'icon_settings': 128,
        'icon_restart': 128, 'icon_coin': 128, 'icon_star': 128, 'icon_ad': 128, 'icon_home': 128,
        'icon_wheel': 128, 'icon_calendar': 128, 'icon_trophy': 128, 'icon_palette': 128,
    }
    for name, size in squares.items():
        img = key_green(raw(name))
        if name.startswith('ov_ice') or name == 'ov_question':
            img = fit_square(img, size, pad=0.0)
        else:
            img = fit_square(img, size)
        img.save(os.path.join(OUT, name + '.png'), optimize=True)
    for name in ['deco_vine', 'deco_curtain']:
        img = key_green(raw(name))  # trimmed to content, then stretched to the tube texture box
        img.resize((256, 968), Image.LANCZOS).save(os.path.join(OUT, name + '.png'), optimize=True)
    logo = key_green(raw('logo'))
    s = 900 / logo.width
    logo.resize((900, round(logo.height * s)), Image.LANCZOS).save(os.path.join(OUT, 'logo.png'), optimize=True)
    print('keyed done')


if __name__ == '__main__':
    # V2: backgrounds / tubes / balls are pure procedural vectors (tools/vector_art.py);
    # only overlays, decorations, icons and the logo still come from the keyed raw art.
    import vector_art
    vector_art.main()
    keyed()
