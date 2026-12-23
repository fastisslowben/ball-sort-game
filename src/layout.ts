import type { Board } from './contracts'

/** Palette indices are identical to level/save colour IDs. Index zero is the empty slot. */
export const palette = [
  ['empty_slot', '00000000', '00000000', '00000000', ''],
  ['ball_01_orange', 'F67500', 'F9AE69', 'FE9E03', '●'],
  ['ball_02_purple', '5C00B2', '9F6ACE', '8B0EF7', '◆'],
  ['ball_03_green', '008D00', '6CBC71', '00DD04', '▲'],
  ['ball_04_red', 'BB0000', 'D86A6B', 'F70B0C', '✚'],
  ['ball_05_silver', '838383', '9A9A9A', 'AFB0AF', '○'],
  ['ball_06_blue', '0045B4', '6F95D1', '0085F4', '╱'],
  ['ball_07_yellow', 'E1CB00', 'EADE69', 'F9EA1B', '★'],
  ['ball_08_cyan', '00B3B3', '62CDCC', '1BF5F2', '═'],
  ['ball_09_magenta', '9B0084', 'C170B5', 'E30BBF', '♥'],
  ['ball_10_pink', 'F47DE4', 'F081E0', 'FEA5FA', '✿'],
  ['ball_11_lavender', '8885ED', '9F9EEF', 'C8C4F6', '■'],
  ['ball_12_pine', '00472E', '668D82', '009540', '▼'],
  ['ball_13_brown', '5B2409', 'A88B7D', '9B3E0F', '#'],
].map(([key, color, highlight, rim, glyph]) => ({
  key,
  color: '#' + color,
  highlight: '#' + highlight,
  rim: '#' + rim,
  glyph,
}))

export const geometry = {
  height: 4.84,
  width: 1.28,
  border: 0.1,
  radius: 0.51,
  ballSpace: 0.06,
  lift: 0.2,
  topPadding: 0.3,
  tubeSpace: 0.1,
  avgSpaceCount: 7,
  wrap: 6,
  deep: 9,
}
export const liftRatio = (geometry.height * geometry.lift) / (2 * geometry.radius)
export const arcRatio = 0.65 / (2 * geometry.radius)
export type Box = { x: number; y: number; w: number; h: number; d: number; hitW: number; col: number }

export function mouth(box: Box) {
  return box.y - box.h / 2
}
export function slotY(box: Box, index: number) {
  return box.y + box.h / 2 - box.d * (0.62 + index * 1.04)
}
export function raised(box: Box) {
  return mouth(box) - box.d * liftRatio
}

/**
 * CSS coordinates (not backing-store pixels). Screen envelopes follow design §2.5.
 * A 1.30D row gap alone would collide with the lifted ball in §5.1, so allow
 * the full 0.968WU lift + float + radius + 0.25D clearance between rows.
 */
export function layout(b: Board, w: number, h: number, top: number, bottom: number): Box[] {
  const n = b.tubes.length
  if (!n) return []
  const rows = n > geometry.wrap ? 2 : 1
  const cols = Math.ceil(n / rows)
  const width = w > h ? Math.min(w * 0.92, h * 0.72) : w * (cols === 9 ? 0.97 : 0.94)
  const cap = Math.max(...b.tubes.map((t) => t.capacity))
  // Retain the same transform when the tutorial hand switches sides or the
  // player adds capacity. Keep both the lifting ball and pointer off the HUD.
  const tutorial = cap === 4 && n <= 5 && b.tubes.reduce((sum, t) => sum + t.balls.length, 0) === 4
  if (tutorial) top += h * 0.04 + 38
  const available = Math.max(1, bottom - top)
  const depth = cap * 1.04 + 0.35
  const lift = liftRatio + 0.5 + 0.03
  const head = lift + arcRatio / 2
  const gap = Math.max(1.3, lift + 0.25)
  const tail = tutorial ? 1.52 : 0
  const units = rows * depth + (rows - 1) * gap + head + tail
  const d = Math.min(width / (cols * 1.46), width * 0.19, available / units)
  const pitch = Math.min(width / cols, Math.max(44, d * (cols <= 3 ? 2.08 : 3.3)))
  const rowSpace = Math.min(available - units * d, 0.6 * d) * (rows - 1) + gap * d
  const surplus = available - (depth * rows + head + tail) * d - rowSpace * (rows - 1)
  const y0 = top + (head + depth / 2) * d + Math.max(0, surplus * 0.5 - head * d * 0.32)
  const hitW = Math.min(pitch, Math.max(44, d * 1.46))
  return b.tubes.map((tube, i) => {
    const row = +(i >= cols),
      col = i - row * cols
    const count = row ? n - cols : cols
    const short = (cap - tube.capacity) * 1.04 * d
    return {
      x: w * 0.5 + (col - (count - 1) / 2) * pitch,
      y: y0 + row * (depth * d + rowSpace) + short * 0.5,
      w: d * 1.24,
      h: depth * d - short,
      d,
      hitW,
      col,
    }
  })
}

export function hitTest(boxes: Box[], x: number, y: number, selected = -1) {
  for (let i = 0; i < boxes.length; i++) {
    const t = boxes[i]
    if (Math.abs(x - t.x) > t.hitW * 0.5) continue
    if (
      y >= mouth(t) - (i === selected ? t.d * 1.5 : Math.min(12, t.d * 0.55)) &&
      y <= t.y + t.h * 0.5 + Math.min(0.2 * t.d, 12)
    )
      return i
  }
  return -1
}
