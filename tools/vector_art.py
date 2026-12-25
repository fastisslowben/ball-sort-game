"""V2 "Clean 2D Glossy Vector Candy" art generator — 100 % procedural, no raster sources.

Outputs (public/assets/img):
 - 6 theme backgrounds  -> 1080x1920 WEBP: upper 65 % zero-noise gradient, lower 35 % flat
                           vector silhouettes (midnight / charcoal keep a pure field)
 - 13 candy balls       -> 256x256 PNG, drawn at 4x and box-downsampled:
                           center->rim gradient (no dark shading), bottom rim crescent (a .78),
                           crisp double white 10:30 highlight (a .92, ~1.5 px soft edge)
 - 4 tube skin previews -> 256x968 PNG thin-outline 2D tubes (shop thumbnails; the board draws
                           the same geometry as canvas vectors in boardRenderer.ts)
Usage: python3 tools/vector_art.py   (also invoked by tools/process_art.py)
"""
import math
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'public', 'assets', 'img')
os.makedirs(OUT, exist_ok=True)

# id, key, center, rim  (dev spec §2.1 truth table)
BALLS = [
    ('ball_01_orange', '#F67500', '#FE9E03'),
    ('ball_02_purple', '#5C00B2', '#8B0EF7'),
    ('ball_03_green', '#008D00', '#00DD04'),
    ('ball_04_red', '#BB0000', '#F70B0C'),
    ('ball_05_silver', '#838383', '#AFB0AF'),
    ('ball_06_blue', '#0045B4', '#0085F4'),
    ('ball_07_yellow', '#E1CB00', '#F9EA1B'),
    ('ball_08_cyan', '#00B3B3', '#1BF5F2'),
    ('ball_09_magenta', '#9B0084', '#E30BBF'),
    ('ball_10_pink', '#F47DE4', '#FEA5FA'),
    ('ball_11_lavender', '#8885ED', '#C8C4F6'),
    ('ball_12_pine', '#00472E', '#009540'),
    ('ball_13_brown', '#5B2409', '#9B3E0F'),
]


def rgb(h):
    h = h.lstrip('#')
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], dtype=float)


def smooth(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


# ------------------------------------------------------------------ balls
def ball(center, rim, size=256, ss=4):
    N = size * ss
    R = N / 2
    yy, xx = np.mgrid[0:N, 0:N].astype(float)
    u = (xx + 0.5 - R) / R
    v = (yy + 0.5 - R) / R
    d = np.sqrt(u * u + v * v)
    C, M = rgb(center), rgb(rim)
    # body: saturated center, brightening + purifying toward the lower outer rim (never darker)
    lower = smooth(-0.25, 1.0, v)
    edge = smooth(0.25, 1.0, d)
    t = np.clip(lower * edge * 1.15, 0, 1) ** 1.1
    col = C[None, None] * (1 - t[..., None]) + M[None, None] * t[..., None]
    # a gentle lift on the upper-left lobe keeps the sphere reading round without any shadow
    lift = smooth(1.0, 0.0, np.sqrt((u + 0.35) ** 2 + (v + 0.4) ** 2)) * 0.16
    col = col * (1 - lift[..., None]) + 255 * lift[..., None]
    # bottom self-lit crescent (inner arc, lower 30 %), rim HEX @ 0.78
    cres = ((d < 0.9) & (np.sqrt(u * u + (v + 0.17) ** 2) > 0.9)).astype(float)
    cres = np.array(Image.fromarray((cres * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(ss * 2.2))) / 255
    cres *= smooth(0.35, 0.6, v) * 0.78
    col = col * (1 - cres[..., None]) + M[None, None] * cres[..., None]
    # double crisp white highlight at 10:30
    hl = Image.new('L', (N, N), 0)
    dr = ImageDraw.Draw(hl)
    rr = 0.68 * R
    th = 0.13 * N  # 13 % of the diameter
    pts = [(R + rr * math.cos(math.radians(a)), R + rr * math.sin(math.radians(a))) for a in np.linspace(208, 238, 24)]
    dr.line(pts, fill=255, width=int(th), joint='curve')
    for p in (pts[0], pts[-1]):
        dr.ellipse([p[0] - th / 2, p[1] - th / 2, p[0] + th / 2, p[1] + th / 2], fill=255)
    a2 = math.radians(190)
    p2 = (R + rr * math.cos(a2) - 0.02 * N, R + rr * math.sin(a2) + 0.035 * N)
    r2 = 0.03 * N  # 6 % diameter dot
    dr.ellipse([p2[0] - r2, p2[1] - r2 * 1.15, p2[0] + r2, p2[1] + r2 * 1.15], fill=255)
    hl = hl.filter(ImageFilter.GaussianBlur(ss * 0.75))  # ~1.5 px soft edge @128
    h = np.array(hl).astype(float) / 255 * 0.92
    col = col * (1 - h[..., None]) + 255 * h[..., None]
    alpha = (d <= 1.0).astype(float) * 255
    img = Image.fromarray(np.dstack([np.clip(col, 0, 255), alpha]).astype(np.uint8), 'RGBA')
    # premultiplied-safe downsample
    return img.resize((size, size), Image.BOX)


def balls():
    for key, c, r in BALLS:
        ball(c, r).save(os.path.join(OUT, key + '.png'), optimize=True)
    print('balls: 13 vector candy sprites')


# ------------------------------------------------------------------ tubes (shop thumbnails)
TUBE_WALL, TUBE_HI = (125, 141, 178), (153, 169, 206)


def tube(style, W=256, H=968, ss=4):
    w, h = W * ss, H * ss
    img = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    dr = ImageDraw.Draw(img)
    flare = 0.06
    bw = w / (1 + 2 * flare)  # body width; lip extends 6 % each side
    x0 = (w - bw) / 2
    x1 = x0 + bw
    lw = max(2, round(bw * 0.032))
    lipH = lw * 2.4
    top = lipH / 2 + lw
    bot = h - lw
    r = bw / 2 if style != 'pillar' else bw * 0.28
    back = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    bd = ImageDraw.Draw(back)
    bd.rounded_rectangle([x0, top - r if style != 'pillar' else top, x1, bot], radius=r, fill=(12, 10, 42, 72))
    bd.rectangle([x0, top, x1, top + r], fill=(12, 10, 42, 72))
    img.alpha_composite(back)
    # wall outline
    dr.line([(x0, top), (x0, bot - r)], fill=TUBE_WALL + (255,), width=lw)
    dr.line([(x1, top), (x1, bot - r)], fill=TUBE_WALL + (255,), width=lw)
    if style != 'pillar':
        dr.arc([x0 - lw / 2, bot - 2 * r, x1 + lw / 2, bot + lw / 2], 0, 180, fill=TUBE_WALL + (255,), width=lw)
    else:
        dr.arc([x0, bot - 2 * r, x0 + 2 * r, bot], 90, 180, fill=TUBE_WALL + (255,), width=lw)
        dr.arc([x1 - 2 * r, bot - 2 * r, x1, bot], 0, 90, fill=TUBE_WALL + (255,), width=lw)
        dr.line([(x0 + r, bot - lw / 2), (x1 - r, bot - lw / 2)], fill=TUBE_WALL + (255,), width=lw)
    # outer-edge highlight
    dr.line([(x0 - lw * 0.35, top + lipH), (x0 - lw * 0.35, bot - r)], fill=TUBE_HI + (255,), width=max(1, lw // 3))
    if style == 'frosted':
        ins = lw * 2.2
        dr.line([(x0 + ins, top + lipH), (x0 + ins, bot - r)], fill=TUBE_HI + (110,), width=max(1, lw // 3))
        dr.line([(x1 - ins, top + lipH), (x1 - ins, bot - r)], fill=TUBE_HI + (110,), width=max(1, lw // 3))
    if style == 'flask':
        for k in range(4):
            y = top + (bot - top) * (0.3 + 0.14 * k)
            dr.line([(x1 - lw * 3.2, y), (x1, y)], fill=TUBE_WALL + (255,), width=max(1, lw // 2))
    # capsule lip(s)
    lips = [top] + ([top + lipH * 1.25] if style == 'flask' else [])
    for ly in lips:
        dr.rounded_rectangle([0 + lw / 2, ly - lipH / 2, w - lw / 2, ly + lipH / 2], radius=lipH / 2, fill=TUBE_WALL + (255,))
        dr.line([(lipH / 2, ly - lipH / 2 + lw * 0.4), (w - lipH / 2, ly - lipH / 2 + lw * 0.4)], fill=TUBE_HI + (255,), width=max(1, lw // 2))
    return img.resize((W, H), Image.BOX)


def tubes():
    for name in ['crystal', 'frosted', 'flask', 'pillar']:
        tube(name).save(os.path.join(OUT, 'tube_' + name + '.png'), optimize=True)
    print('tubes: 4 vector outline previews')


# ------------------------------------------------------------------ backgrounds
BW, BH = 1080, 1920
SS = 2


def vgrad(stops, h=BH, w=BW):
    ys = np.linspace(0, 1, h)
    pos = [p for p, _ in stops]
    cols = np.array([rgb(c) for _, c in stops])
    col = np.stack([np.interp(ys, pos, cols[:, i]) for i in range(3)], axis=1)
    # 1/255 ordered dither kills WEBP banding without visible noise
    bayer = (np.indices((h, w)).sum(axis=0) % 2 - 0.5) * 0.6
    return np.clip(col[:, None, :] + bayer[..., None], 0, 255)


def to_img(arr):
    return Image.fromarray(arr.astype(np.uint8), 'RGB')


def silhouette(img, color, pts_fn, drop=90):
    """draw a flat polygon layer at SS and composite (crisp vector edges); `drop` keeps every
    silhouette peak below ~70 % height so the board zone stays an empty gradient"""
    W, H = img.size
    layer = Image.new('L', (W * SS, H * SS), 0)
    d = ImageDraw.Draw(layer)
    if drop:
        tmp = Image.new('L', (W * SS, H * SS), 0)
        pts_fn(ImageDraw.Draw(tmp), SS)
        layer.paste(tmp.crop((0, 0, W * SS, (H - drop) * SS)), (0, drop * SS))
    else:
        pts_fn(d, SS)
    layer = layer.resize((W, H), Image.LANCZOS)
    img.paste(Image.new('RGB', (W, H), color), (0, 0), layer)


def ridge(seed, base_y, amp, n=9):
    rnd = np.random.RandomState(seed)
    xs = np.linspace(-60, BW + 60, n)
    ys = base_y - rnd.uniform(0.2, 1.0, n) * amp
    return list(zip(xs, ys))


def mountains(d, s, pts):
    poly = [(x * s, y * s) for x, y in pts] + [((BW + 60) * s, BH * s), (-60 * s, BH * s)]
    d.polygon(poly, fill=255)


def pines(d, s, xs, base, hgt):
    for x, k in xs:
        H = hgt * k
        W = H * 0.42
        for j in range(3):
            y0 = base - H * (0.3 + 0.28 * j)
            ww = W * (1 - 0.25 * j)
            d.polygon([((x - ww / 2) * s, (y0 + H * 0.32) * s), (x * s, (y0 - H * 0.12) * s), ((x + ww / 2) * s, (y0 + H * 0.32) * s)], fill=255)
        d.rectangle([(x - W * 0.07) * s, (base - H * 0.3) * s, (x + W * 0.07) * s, (base + 4) * s], fill=255)


def star4(d, s, x, y, r):
    q = r * 0.28
    d.polygon([(x * s, (y - r) * s), ((x + q) * s, (y - q) * s), ((x + r) * s, y * s), ((x + q) * s, (y + q) * s),
               (x * s, (y + r) * s), ((x - q) * s, (y + q) * s), ((x - r) * s, y * s), ((x - q) * s, (y - q) * s)], fill=255)


def bg_midnight():
    img = to_img(vgrad([(0, '#130F3A'), (0.5, '#110E37'), (1, '#0E0C33')]))
    stars = [(170, 1240, 20, '#332C82'), (905, 1380, 16, '#262066'), (215, 1700, 14, '#262066'),
             (880, 1745, 22, '#332C82'), (160, 380, 12, '#262066'), (925, 470, 14, '#332C82'), (560, 1850, 12, '#262066')]
    for x, y, r, c in stars:
        silhouette(img, tuple(int(v) for v in rgb(c)), lambda d, s, x=x, y=y, r=r: star4(d, s, x, y, r), drop=0)
    return img


def bg_charcoal():
    a = vgrad([(0, '#363636'), (1, '#363636')])
    a[::72, :, :] = a[::72, :, :] * (1 - 0.035) + 255 * 0.035
    a[:, ::72, :] = a[:, ::72, :] * (1 - 0.035) + 255 * 0.035
    return to_img(a)


def bg_mint():
    img = to_img(vgrad([(0, '#57C9A3'), (0.65, '#8FE7C3'), (1, '#8FE7C3')]))
    far, near = (38, 101, 89), (26, 80, 71)
    silhouette(img, (61, 140, 120), lambda d, s: mountains(d, s, ridge(3, 1420, 180, 7)))
    silhouette(img, far, lambda d, s: mountains(d, s, ridge(7, 1560, 140, 10)))
    silhouette(img, far, lambda d, s: pines(d, s, [(120, 1.0), (205, 0.8), (880, 0.9), (965, 1.1), (1040, 0.75)], 1600, 190))
    silhouette(img, near, lambda d, s: mountains(d, s, [(-60, 1730), (240, 1690), (540, 1720), (820, 1680), (1140, 1710)]))
    silhouette(img, near, lambda d, s: pines(d, s, [(50, 1.25), (150, 0.95), (330, 0.7), (760, 0.8), (930, 1.2), (1030, 0.95)], 1760, 230))
    return img


def bg_ocean():
    img = to_img(vgrad([(0, '#28599E'), (0.65, '#164487'), (1, '#123A75')]))

    def waves(base, amp, ph, k):
        def f(d, s):
            pts = [(x, base + math.sin(x / 1080 * math.pi * k + ph) * amp) for x in range(-60, BW + 61, 20)]
            mountains(d, s, pts)
        return f
    silhouette(img, (24, 74, 140), waves(1440, 26, 0.3, 3))
    silhouette(img, (19, 56, 112), waves(1560, 30, 1.6, 2.5))
    silhouette(img, (15, 42, 86), waves(1690, 32, 2.6, 3.5))
    silhouette(img, (13, 33, 66), waves(1810, 26, 0.9, 2))
    return img


def bg_sunset():
    img = to_img(vgrad([(0, '#D75922'), (0.65, '#E8853F'), (1, '#E8853F')]))
    silhouette(img, (246, 178, 92), lambda d, s: d.ellipse([(540 - 140) * s, (1350 - 140) * s, (540 + 140) * s, (1350 + 140) * s], fill=255))
    silhouette(img, (176, 72, 44), lambda d, s: mountains(d, s, ridge(11, 1450, 150, 8)))
    silhouette(img, (140, 54, 40), lambda d, s: mountains(d, s, ridge(5, 1600, 120, 9)))
    silhouette(img, (124, 47, 38), lambda d, s: mountains(d, s, [(-60, 1760), (300, 1720), (620, 1750), (900, 1705), (1140, 1740)]))
    return img


def bg_aurora():
    img = to_img(vgrad([(0, '#14132E'), (0.65, '#5D52A1'), (1, '#5D52A1')]))
    silhouette(img, (72, 63, 138), lambda d, s: mountains(d, s, [(-60, 1500), (160, 1330), (330, 1460), (560, 1300), (790, 1470), (950, 1360), (1140, 1480)]))
    silhouette(img, (58, 50, 112), lambda d, s: mountains(d, s, ridge(9, 1620, 150, 9)))
    silhouette(img, (45, 39, 91), lambda d, s: mountains(d, s, [(-60, 1770), (260, 1720), (600, 1760), (880, 1715), (1140, 1750)]))
    return img


def backgrounds():
    for name, fn in [('midnight', bg_midnight), ('charcoal', bg_charcoal), ('mint', bg_mint),
                     ('ocean', bg_ocean), ('sunset', bg_sunset), ('aurora', bg_aurora)]:
        fn().save(os.path.join(OUT, 'bg_' + name + '.webp'), 'WEBP', quality=92, method=6)
    print('backgrounds: 6 vector themes')


def main():
    backgrounds()
    tubes()
    balls()
    stale = os.path.join(OUT, 'ball_shade.png')
    if os.path.exists(stale):
        os.remove(stale)


if __name__ == '__main__':
    main()
