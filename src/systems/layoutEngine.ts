// LayoutEngine — 2..15 tube single / double row layout, envelope fit inside the board
// rect, hitbox extension to gap mid-lines, and the <24px compact fallback (design spec §2.5, §5.1).
import { GEOMETRY } from '../core/constants';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TubeLayout {
  x: number; // left of the tube body
  y: number; // top (rim) of the tube body
  w: number;
  h: number;
  cx: number;
  hit: Rect;
  row: number;
}

export interface BoardLayout {
  D: number;
  tubeW: number;
  tubeH: number;
  gap: number;
  pitch: number;
  rows: number[];
  tubes: TubeLayout[];
  capacity: number;
  compact: boolean;
  board: Rect;
  envelope: Rect; // union of tubes + lift clearance
}

export function rowSplit(n: number): number[] {
  if (n <= GEOMETRY.rowWrapCount) return [n];
  return [Math.ceil(n / 2), Math.floor(n / 2)];
}

export function tubeHeightFor(capacity: number, D: number): number {
  return (capacity * GEOMETRY.tubeHeightPerBall + GEOMETRY.tubeHeightPad) * D;
}

/** bottom padding inside the tube (rounded base) and step between ball centers */
export const SLOT = { bottomPadPerD: 0.12, pitchPerD: GEOMETRY.tubeHeightPerBall };

export function computeLayout(n: number, capacity: number, board: Rect, maxD = 64, compact = false): BoardLayout {
  const rows = rowSplit(n);
  const perRow = rows[0];
  const r = rows.length;
  const g = GEOMETRY;
  const nEff = Math.max(perRow, 4); // never let 2–3 tubes grow into giant columns
  const Dw = board.w / (g.tubeWidthPerD * nEff + g.compactGapPerD * (nEff - 1));
  const Dh = board.h / (r * (capacity * g.tubeHeightPerBall + g.tubeHeightPad) + (r - 1) * g.rowGapPerD + g.liftClearancePerD);
  const D = Math.max(8, Math.min(Dw, Dh, maxD));
  const tubeW = g.tubeWidthPerD * D;
  const tubeH = tubeHeightFor(capacity, D);
  const rowGap = g.rowGapPerD * D;
  const lift = g.liftClearancePerD * D;
  const blockH = lift + r * tubeH + (r - 1) * rowGap;
  const top = board.y + Math.max(0, (board.h - blockH) / 2) + lift;
  const tubes: TubeLayout[] = [];
  let gapUsed = g.compactGapPerD * D;
  rows.forEach((count, ri) => {
    let gap = g.compactGapPerD * D;
    if (count <= g.avgSpaceCount) {
      // spread: share remaining safe width evenly, bounded to keep the board compact
      const free = board.w - count * tubeW;
      gap = Math.min(Math.max(gap, free / (count + 1)), tubeW * 1.1);
    }
    if (ri === 0) gapUsed = gap;
    const rowW = count * tubeW + (count - 1) * gap;
    const x0 = board.x + (board.w - rowW) / 2;
    const y = top + ri * (tubeH + rowGap);
    for (let k = 0; k < count; k++) {
      const x = x0 + k * (tubeW + gap);
      tubes.push({ x, y, w: tubeW, h: tubeH, cx: x + tubeW / 2, row: ri, hit: { x: 0, y: 0, w: 0, h: 0 } });
    }
  });
  // hitboxes: extend horizontally to the mid-line of neighboring gaps, vertically over the hover zone
  for (let i = 0; i < tubes.length; i++) {
    const t = tubes[i];
    const sameRow = tubes.filter((o) => o.row === t.row);
    const k = sameRow.indexOf(t);
    const left = k > 0 ? (sameRow[k - 1].x + sameRow[k - 1].w + t.x) / 2 : t.x - Math.max(gapUsed / 2, (g.minHitWidthCss - t.w) / 2);
    const right = k < sameRow.length - 1 ? (t.x + t.w + sameRow[k + 1].x) / 2 : t.x + t.w + Math.max(gapUsed / 2, (g.minHitWidthCss - t.w) / 2);
    const hy = t.y - lift * 0.8;
    t.hit = { x: left, y: hy, w: right - left, h: t.h + (t.y - hy) + D * 0.2 };
  }
  const minX = Math.min(...tubes.map((t) => t.x));
  const maxX = Math.max(...tubes.map((t) => t.x + t.w));
  const maxY = Math.max(...tubes.map((t) => t.y + t.h));
  return {
    D, tubeW, tubeH, gap: gapUsed, pitch: tubeW + gapUsed, rows, tubes, capacity, compact, board,
    envelope: { x: minX, y: top - lift, w: maxX - minX, h: maxY - (top - lift) },
  };
}

/** choose normal or compact board rect (compact when D would fall under 24 CSS px) */
export function computeAdaptiveLayout(n: number, capacity: number, normal: Rect, compactRect: Rect, maxD = 64): BoardLayout {
  const a = computeLayout(n, capacity, normal, maxD, false);
  if (a.D >= GEOMETRY.compactBallThresholdCss) return a;
  const b = computeLayout(n, capacity, compactRect, maxD, true);
  return b.D > a.D ? b : a;
}

export function slotCenter(l: BoardLayout, tubeIndex: number, slot: number): { x: number; y: number } {
  const t = l.tubes[tubeIndex];
  const D = l.D;
  return { x: t.cx, y: t.y + t.h - SLOT.bottomPadPerD * D - D / 2 - slot * SLOT.pitchPerD * D };
}

export function hoverCenter(l: BoardLayout, tubeIndex: number): { x: number; y: number } {
  const t = l.tubes[tubeIndex];
  return { x: t.cx, y: t.y - GEOMETRY.hoverAboveRimPerD * l.D };
}

export function hitTest(l: BoardLayout, x: number, y: number): number {
  for (let i = 0; i < l.tubes.length; i++) {
    const h = l.tubes[i].hit;
    if (x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) return i;
  }
  return -1;
}

/** pad layout: board safe width min(vw × 0.92, vh × 0.72) */
export function boardSafeWidth(vw: number, vh: number): number {
  if (vw > vh) return Math.min(vw * GEOMETRY.boardSafeWidthRatio, vh * GEOMETRY.padBoardHeightRatio);
  return vw * GEOMETRY.boardSafeWidthRatio;
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}
