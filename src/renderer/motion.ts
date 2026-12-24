// Easing curves + segment-based ball motion (VFX spec §2).
export type Ease = (t: number) => number;

export const Easing = {
  linear: (t: number) => t,
  outQuad: (t: number) => 1 - (1 - t) * (1 - t),
  inQuad: (t: number) => t * t,
  outCubic: (t: number) => 1 - Math.pow(1 - t, 3),
  inCubic: (t: number) => t * t * t,
  inOutCubic: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  inOutSine: (t: number) => -(Math.cos(Math.PI * t) - 1) / 2,
  outBack: (t: number) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  },
  outExpo: (t: number) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
};

export interface Pt {
  x: number;
  y: number;
}

export interface Seg {
  start: number; // absolute clock ms
  dur: number;
  kind: 'line' | 'quad' | 'hold' | 'spiral';
  p0: Pt;
  p1: Pt;
  ctrl?: Pt;
  ease: Ease;
  /** scale keyframes over the segment: [t, sx, sy][] (t in 0..1) */
  scale?: Array<[number, number, number]>;
  layer?: number;
}

export interface Motion {
  segs: Seg[];
  end: number;
}

export function makeMotion(segs: Seg[]): Motion {
  const end = segs.reduce((m, s) => Math.max(m, s.start + s.dur), 0);
  return { segs, end };
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function scaleAt(kf: Array<[number, number, number]> | undefined, t: number): [number, number] {
  if (!kf || kf.length === 0) return [1, 1];
  if (t <= kf[0][0]) return [kf[0][1], kf[0][2]];
  for (let i = 1; i < kf.length; i++) {
    if (t <= kf[i][0]) {
      const a = kf[i - 1];
      const b = kf[i];
      const k = (t - a[0]) / Math.max(1e-6, b[0] - a[0]);
      return [lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
    }
  }
  const l = kf[kf.length - 1];
  return [l[1], l[2]];
}

export interface MotionSample {
  x: number;
  y: number;
  sx: number;
  sy: number;
  layer: number;
  done: boolean;
}

export function sampleMotion(m: Motion, now: number): MotionSample {
  // find the active (or last started) segment
  let seg = m.segs[0];
  for (const s of m.segs) if (now >= s.start) seg = s;
  const raw = Math.max(0, Math.min(1, (now - seg.start) / Math.max(1, seg.dur)));
  const t = now < seg.start ? 0 : seg.ease(raw);
  let x: number;
  let y: number;
  if (seg.kind === 'quad' && seg.ctrl) {
    const u = 1 - t;
    x = u * u * seg.p0.x + 2 * u * t * seg.ctrl.x + t * t * seg.p1.x;
    y = u * u * seg.p0.y + 2 * u * t * seg.ctrl.y + t * t * seg.p1.y;
  } else if (seg.kind === 'spiral') {
    x = lerp(seg.p0.x, seg.p1.x, t) + Math.sin(t * Math.PI * 3) * (seg.ctrl?.x ?? 0) * (1 - t);
    y = lerp(seg.p0.y, seg.p1.y, t) - Math.sin(t * Math.PI) * (seg.ctrl?.y ?? 0);
  } else if (seg.kind === 'hold') {
    x = seg.p0.x;
    y = seg.p0.y;
  } else {
    x = lerp(seg.p0.x, seg.p1.x, t);
    y = lerp(seg.p0.y, seg.p1.y, t);
  }
  const [sx, sy] = scaleAt(seg.scale, raw);
  return { x, y, sx, sy, layer: seg.layer ?? 50, done: now >= m.end };
}

/** k-ball consecutive transfer: last ball lands at (k-1)·45 + 220 ms (VFX spec §2.3) */
export function transferEndTime(k: number, stagger = 45, arc = 120, drop = 100): number {
  return (k - 1) * stagger + arc + drop;
}
