#!/usr/bin/env python3
"""
Process all original image-generator outputs from the artifact directory into
production-ready, alpha-cleaned, exact-dimension WebP/PNG assets in public/assets/images/.
Also derives the 13 calibrated single-source-of-truth colored glossy ball sprites
from the generated crystal sphere lighting map.
"""

import glob
import os
import sys
import numpy as np
from PIL import Image, ImageFilter, ImageDraw

ARTIFACT_DIR = "/Users/benben/Library/Application Support/orca/agy-sessions/96bbb446878772ffebdb1b1c6e55cda1/brain/47b1cb45-f2c5-4972-b874-f9284725bf26"
OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "assets", "images")
os.makedirs(OUT_DIR, exist_ok=True)


def find_latest(prefix: str) -> str:
    matches = sorted(glob.glob(os.path.join(ARTIFACT_DIR, f"{prefix}_*.jpg")) +
                     glob.glob(os.path.join(ARTIFACT_DIR, f"{prefix}_*.png")))
    if not matches:
        raise FileNotFoundError(f"Missing generated asset for prefix: {prefix}")
    return matches[-1]


def remove_white_bg(img: Image.Image, threshold: int = 238, feather: int = 24) -> Image.Image:
    """Flood-fill background removal from image edges so white interior details are preserved."""
    rgba = img.convert("RGBA")
    arr = np.array(rgba, dtype=np.float32)
    h, w, _ = arr.shape
    r, g, b = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2]
    # Distance from pure white
    dist = np.sqrt((255.0 - r) ** 2 + (255.0 - g) ** 2 + (255.0 - b) ** 2)
    is_bg_cand = dist < (255.0 - threshold) * 1.75

    # Flood fill from all 4 borders using BFS
    visited = np.zeros((h, w), dtype=bool)
    stack = []
    for x in range(w):
        if is_bg_cand[0, x]:
            visited[0, x] = True
            stack.append((0, x))
        if is_bg_cand[h - 1, x]:
            visited[h - 1, x] = True
            stack.append((h - 1, x))
    for y in range(h):
        if is_bg_cand[y, 0] and not visited[y, 0]:
            visited[y, 0] = True
            stack.append((y, 0))
        if is_bg_cand[y, w - 1] and not visited[y, w - 1]:
            visited[y, w - 1] = True
            stack.append((y, w - 1))

    while stack:
        cy, cx = stack.pop()
        for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
            if 0 <= ny < h and 0 <= nx < w and not visited[ny, nx] and is_bg_cand[ny, nx]:
                visited[ny, nx] = True
                stack.append((ny, nx))

    alpha = np.where(visited, 0.0, 255.0).astype(np.float32)
    # Soft feather 1-2px around edges for crisp anti-aliased cutout
    alpha_img = Image.fromarray(alpha.astype(np.uint8), mode="L").filter(ImageFilter.GaussianBlur(radius=0.8))
    alpha_arr = np.array(alpha_img, dtype=np.float32)
    # Eliminate near-white halo on semi-transparent boundary pixels
    near_edge = (alpha_arr > 0) & (alpha_arr < 245)
    alpha_arr = np.where(near_edge & (dist < feather), 0.0, alpha_arr)
    arr[:, :, 3] = np.clip(alpha_arr, 0, 255)
    return Image.fromarray(arr.astype(np.uint8), mode="RGBA")


def extract_glass_from_black(img: Image.Image, boost: float = 1.35) -> Image.Image:
    """Convert translucent glass/ice sprite on pure black background into true RGBA transparency."""
    rgb = img.convert("RGB")
    arr = np.array(rgb, dtype=np.float32)
    lum = 0.299 * arr[:, :, 0] + 0.587 * arr[:, :, 1] + 0.114 * arr[:, :, 2]
    max_c = np.max(arr, axis=2)
    # Suppress tiny JPEG black compression noise (< 10)
    clean_max = np.maximum(0.0, max_c - 10.0) / 245.0
    alpha = np.clip((clean_max ** 0.72) * 255.0 * boost, 0.0, 255.0)
    # Un-premultiply RGB safely so highlights stay crisp white/cyan without darkening
    scale = np.where(alpha > 4.0, 255.0 / np.maximum(alpha, 18.0), 0.0)
    out = np.zeros((arr.shape[0], arr.shape[1], 4), dtype=np.uint8)
    out[:, :, 0] = np.clip(arr[:, :, 0] * np.minimum(scale, 2.2), 0, 255).astype(np.uint8)
    out[:, :, 1] = np.clip(arr[:, :, 1] * np.minimum(scale, 2.2), 0, 255).astype(np.uint8)
    out[:, :, 2] = np.clip(arr[:, :, 2] * np.minimum(scale, 2.2), 0, 255).astype(np.uint8)
    out[:, :, 3] = alpha.astype(np.uint8)
    return Image.fromarray(out, mode="RGBA")


def crop_to_content(rgba: Image.Image, pad_ratio: float = 0.04) -> Image.Image:
    alpha = np.array(rgba.getchannel("A"))
    ys, xs = np.where(alpha > 14)
    if len(xs) == 0 or len(ys) == 0:
        return rgba
    x0, x1 = int(xs.min()), int(xs.max())
    y0, y1 = int(ys.min()), int(ys.max())
    bw, bh = x1 - x0 + 1, y1 - y0 + 1
    px = int(bw * pad_ratio)
    py = int(bh * pad_ratio)
    x0 = max(0, x0 - px)
    y0 = max(0, y0 - py)
    x1 = min(rgba.width - 1, x1 + px)
    y1 = min(rgba.height - 1, y1 + py)
    return rgba.crop((x0, y0, x1 + 1, y1 + 1))


def fit_on_canvas(rgba: Image.Image, target_w: int, target_h: int, fill_ratio: float = 0.90) -> Image.Image:
    cropped = crop_to_content(rgba, pad_ratio=0.02)
    scale = min((target_w * fill_ratio) / cropped.width, (target_h * fill_ratio) / cropped.height)
    nw = max(1, int(round(cropped.width * scale)))
    nh = max(1, int(round(cropped.height * scale)))
    resized = cropped.resize((nw, nh), Image.LANCZOS)
    canvas = Image.new("RGBA", (target_w, target_h), (0, 0, 0, 0))
    canvas.paste(resized, ((target_w - nw) // 2, (target_h - nh) // 2), resized)
    return canvas


def process_backgrounds() -> None:
    bgs = [
        "bg_midnight_starry",
        "bg_classic_charcoal",
        "bg_light_mint",
        "bg_ocean_twilight",
        "bg_warm_sunset",
        "bg_aurora_violet",
    ]
    for name in bgs:
        src = find_latest(name)
        img = Image.open(src).convert("RGB")
        # Resize to crisp 720x1280 (exact 9:16, crisp on mobile/tablet & compact bundle)
        img = img.resize((720, 1280), Image.LANCZOS)
        out_path = os.path.join(OUT_DIR, f"{name}.webp")
        img.save(out_path, format="WEBP", quality=86, method=4)
        print(f"OK bg: {name}.webp ({os.path.getsize(out_path)//1024} KB)")


def process_tubes() -> None:
    tubes = [
        "tube_crystal_default",
        "tube_frosted_bottle",
        "tube_alchemy_flask",
        "tube_prism_pillar",
    ]
    for name in tubes:
        src = find_latest(name)
        img = Image.open(src)
        glass = extract_glass_from_black(img, boost=1.25)
        cropped = crop_to_content(glass, pad_ratio=0.01)
        # Fit into exact 256x968 (aspect ratio 3.781 matching 128x484 spec)
        canvas = cropped.resize((256, 968), Image.LANCZOS)
        out_path = os.path.join(OUT_DIR, f"{name}.png")
        canvas.save(out_path, format="PNG", optimize=True)
        print(f"OK tube: {name}.png ({os.path.getsize(out_path)//1024} KB)")


def extract_circular_ball(src_path: str, size: int = 128, dark_bg: bool = True) -> Image.Image:
    img = Image.open(src_path).convert("RGB")
    arr = np.array(img, dtype=np.float32)
    if dark_bg:
        mask_fg = np.max(arr, axis=2) > 22
    else:
        dist = np.sqrt((255 - arr[:, :, 0]) ** 2 + (255 - arr[:, :, 1]) ** 2 + (255 - arr[:, :, 2]) ** 2)
        mask_fg = dist > 30
    ys, xs = np.where(mask_fg)
    x0, x1 = int(xs.min()), int(xs.max())
    y0, y1 = int(ys.min()), int(ys.max())
    # Force square bounding box around ball center
    cx = (x0 + x1) / 2.0
    cy = (y0 + y1) / 2.0
    r = max(x1 - x0, y1 - y0) / 2.0
    box = (int(cx - r), int(cy - r), int(cx + r), int(cy + r))
    cropped = img.crop(box).resize((size, size), Image.LANCZOS).convert("RGBA")
    # Apply crisp anti-aliased circular alpha mask (margin 2px)
    mask = Image.new("L", (size * 4, size * 4), 0)
    d = ImageDraw.Draw(mask)
    m = 8
    d.ellipse((m, m, size * 4 - m, size * 4 - m), fill=255)
    mask = mask.resize((size, size), Image.LANCZOS)
    cropped.putalpha(mask)
    return cropped


def process_balls() -> None:
    for name in ("ball_skin_glossy", "ball_skin_gem", "ball_skin_pearl"):
        src = find_latest(name)
        ball = extract_circular_ball(src, size=128, dark_bg=True)
        out_path = os.path.join(OUT_DIR, f"{name}.png")
        ball.save(out_path, format="PNG", optimize=True)
        print(f"OK ball skin: {name}.png ({os.path.getsize(out_path)//1024} KB)")

    # Question ball
    q_src = find_latest("ball_question")
    q_ball = extract_circular_ball(q_src, size=128, dark_bg=False)
    q_ball.save(os.path.join(OUT_DIR, "ball_question.png"), format="PNG", optimize=True)
    print("OK ball_question.png")

    # Generate 13 single-source-of-truth calibrated glossy marble sprites from ball_skin_glossy
    glossy = Image.open(os.path.join(OUT_DIR, "ball_skin_glossy.png")).convert("RGBA")
    g_arr = np.array(glossy, dtype=np.float32)
    lum = (0.299 * g_arr[:, :, 0] + 0.587 * g_arr[:, :, 1] + 0.114 * g_arr[:, :, 2]) / 255.0
    alpha = g_arr[:, :, 3]

    spec_colors = [
        ("ball_01_orange",   "#F67500", "#F9AE69", "#FE9E03"),
        ("ball_02_purple",   "#5C00B2", "#9F6ACE", "#8B0EF7"),
        ("ball_03_green",    "#008D00", "#6CBC71", "#00DD04"),
        ("ball_04_red",      "#BB0000", "#D86A6B", "#F70B0C"),
        ("ball_05_silver",   "#838383", "#9A9A9A", "#AFB0AF"),
        ("ball_06_blue",     "#0045B4", "#6F95D1", "#0085F4"),
        ("ball_07_yellow",   "#E1CB00", "#EADE69", "#F9EA1B"),
        ("ball_08_cyan",     "#00B3B3", "#62CDCC", "#1BF5F2"),
        ("ball_09_magenta",  "#9B0084", "#C170B5", "#E30BBF"),
        ("ball_10_pink",     "#F47DE4", "#F081E0", "#FEA5FA"),
        ("ball_11_lavender", "#8885ED", "#9F9EEF", "#C8C4F6"),
        ("ball_12_pine",     "#00472E", "#668D82", "#009540"),
        ("ball_13_brown",    "#5B2409", "#A88B7D", "#9B3E0F"),
    ]

    def hex_rgb(hx: str):
        hx = hx.lstrip("#")
        return np.array([int(hx[0:2], 16), int(hx[2:4], 16), int(hx[4:6], 16)], dtype=np.float32)

    h, w = lum.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    nx = (xx - w * 0.5) / (w * 0.5)
    ny = (yy - h * 0.5) / (h * 0.5)
    # 11:00 top-left specular crescent & bottom bounce rim
    spec_spot = np.exp(-(((nx + 0.34) ** 2) / 0.14 + ((ny + 0.36) ** 2) / 0.11))
    bot_rim = np.clip((ny - 0.15) * 1.4, 0.0, 1.0) * np.exp(-((np.sqrt(nx * nx + ny * ny) - 0.78) ** 2) / 0.045)
    shade = np.clip(0.55 + 0.65 * lum, 0.32, 1.25)

    for key, base_h, hi_h, rim_h in spec_colors:
        base_c = hex_rgb(base_h)
        hi_c = hex_rgb(hi_h)
        rim_c = hex_rgb(rim_h)
        out = np.zeros((h, w, 4), dtype=np.float32)
        for c in range(3):
            col = base_c[c] * shade
            # Blend 11:00 highlight
            w_hi = np.clip(spec_spot * 0.85 + np.maximum(0.0, lum - 0.82) * 2.2, 0.0, 1.0)
            col = col * (1.0 - w_hi * 0.65) + (hi_c[c] * 0.65 + 255.0 * 0.35) * (w_hi * 0.65)
            # Blend bottom ambient bounce rim
            w_rim = np.clip(bot_rim * 0.72, 0.0, 0.85)
            col = col * (1.0 - w_rim) + rim_c[c] * w_rim
            out[:, :, c] = np.clip(col, 0, 255)
        out[:, :, 3] = alpha
        Image.fromarray(out.astype(np.uint8), mode="RGBA").save(
            os.path.join(OUT_DIR, f"{key}.png"), format="PNG", optimize=True
        )
    print("OK 13 calibrated color ball sprites generated from ball_skin_glossy!")


def process_props() -> None:
    white_props = [
        ("prop_cork_stopper", 256, 256, 0.88),
        ("prop_birthday_candle", 256, 256, 0.90),
        ("prop_vine_lock", 256, 256, 0.92),
        ("prop_velvet_curtain", 256, 512, 0.94),
        ("prop_crown_chest", 256, 256, 0.90),
        ("prop_fortune_cookie", 256, 256, 0.88),
        ("prop_magnet_emblem", 256, 256, 0.88),
    ]
    for name, tw, th, fill in white_props:
        src = find_latest(name)
        img = Image.open(src)
        cut = remove_white_bg(img, threshold=232, feather=28)
        final = fit_on_canvas(cut, tw, th, fill_ratio=fill)
        out_path = os.path.join(OUT_DIR, f"{name}.png")
        final.save(out_path, format="PNG", optimize=True)
        print(f"OK prop: {name}.png ({os.path.getsize(out_path)//1024} KB)")

    # Ice crystal (black bg -> translucent glass)
    ice_src = find_latest("prop_ice_crystal")
    ice_cut = extract_glass_from_black(Image.open(ice_src), boost=1.35)
    ice_final = fit_on_canvas(ice_cut, 256, 256, fill_ratio=0.92)
    ice_final.save(os.path.join(OUT_DIR, "prop_ice_crystal.png"), format="PNG", optimize=True)
    print("OK prop_ice_crystal.png")

    # Home logo emblem (midnight indigo bg -> rounded badge webp)
    emb_src = find_latest("emblem_logo_tubes")
    emb = Image.open(emb_src).convert("RGB").resize((640, 360), Image.LANCZOS)
    emb.save(os.path.join(OUT_DIR, "emblem_logo_tubes.webp"), format="WEBP", quality=88)
    print("OK emblem_logo_tubes.webp")


if __name__ == "__main__":
    process_backgrounds()
    process_tubes()
    process_balls()
    process_props()
    print("All original art assets processed cleanly into:", OUT_DIR)
