// GameController — main session control: 9-node gesture state machine, InFlightReservation
// non-blocking queue, k-ball 45 ms staggered transfers, atomic undo stack, shuffle mode,
// add-tube, variant side effects and the 0 → 1620 ms five-track feedback timeline.
import { BoardState, cloneTube } from '../core/boardState';
import { BALL_COLORS, CAMERA_SHAKE, GEOMETRY, ITEMS_CONFIG, PARTICLES, TIMING, TUBE_DELAYS_S } from '../core/constants';
import { ShuffleRules } from '../core/shuffleRules';
import { BallSortSolver, type CancellationToken } from '../core/solver';
import { Rng } from '../core/rng';
import { AdditionalModeFlags, FullTubeEffectId, GameMode, type LevelData, type RecordStep, type SolveStatus } from '../core/types';
import { resolveMagnet, undoMagnet, markMagnetBall } from '../core/postProcessors/magnetProcessor';
import { cookieTriggered } from '../core/postProcessors/cookieProcessor';
import { BehavioralFeedbackRules, type PraiseEvent } from './behavioralFeedback';
import { NoMoveSystem, type RecommendedItem } from './noMoveSystem';
import { computeAdaptiveLayout, hoverCenter, slotCenter, type BoardLayout, type Rect } from './layoutEngine';
import { Easing, makeMotion, sampleMotion, type Motion, type Pt, type Seg } from '../renderer/motion';
import { ParticleSystem, newFlyStarPool } from '../renderer/particles';
import { GameClock, Scheduler } from './clock';
import type { SfxKey, VibrationTiming, VoiceKey } from '../core/constants';

export interface AudioPort {
  playSfx(k: SfxKey, o?: { pitch?: number; gainDb?: number }): void;
  playLand(): void;
  playVoice(k: VoiceKey): void;
}
export interface HapticPort {
  fire(n: VibrationTiming, delayMs?: number): void;
}

export interface GameHooks {
  onPraise?(ev: PraiseEvent): void;
  onWin?(): void;
  onMoveCommitted?(): void;
  onDeadlock?(item: RecommendedItem, stage: 'tip' | 'fullscreen'): void;
  onDeadlockClear?(): void;
  onToast?(msg: string): void;
  onCookie?(color: number): void;
  onStarArrive?(score: number): void;
  onItemsChanged?(): void;
  onNeedRewarded?(kind: 'undo' | 'addTube' | 'shuffle'): void;
  hudStarTarget?(): Pt | null;
  onShuffleMode?(on: boolean): void;
}

export interface BallVis {
  motion: Motion | null;
  flipT0: number; // question flip start (-1 none)
  spawn: boolean;
}

export interface TubeVis {
  shakeT0: number;
  glowT0: number;
  sealT0: number; // cork / candle appear start
  unsealT0: number;
  sealed: boolean;
  popT0: number;
  shuffleT0: number;
  curtainOpenT0: number;
  vineBreakT0: number;
  limitPeelT0: number;
  limitPeelStage: number;
  spawnT0: number;
  magnetPortalT0: number;
}

const newTubeVis = (): TubeVis => ({
  shakeT0: -1e9, glowT0: -1e9, sealT0: -1e9, unsealT0: -1e9, sealed: false, popT0: -1e9, shuffleT0: -1e9,
  curtainOpenT0: -1e9, vineBreakT0: -1e9, limitPeelT0: -1e9, limitPeelStage: 0, spawnT0: -1e9, magnetPortalT0: -1e9,
});

export interface CameraShake {
  t0: number;
  dur: number;
  ampPx: number;
  step: number;
}

export interface GameOptions {
  effect: FullTubeEffectId;
  slowMode: boolean;
  autoImport: boolean;
  waterMode: boolean;
}

type HistoryEntry = RecordStep[];

export class GameController {
  level!: LevelData;
  state!: BoardState;
  private initialTubes: LevelData['tubes'] = [];
  layout!: BoardLayout;
  prevLayout: BoardLayout | null = null;
  layoutT0 = -1e9;
  private boardRect: Rect = { x: 0, y: 0, w: 360, h: 400 };
  private compactRect: Rect = { x: 0, y: 0, w: 360, h: 430 };
  maxD = 64;

  selected = -1;
  reservations = new Map<number, number>(); // tube index → in-flight landings pending
  history: HistoryEntry[] = [];
  ballVis = new Map<string, BallVis>();
  tubeVis: TubeVis[] = [];
  gateUntil = 0; // P1 global effect gate (magnet / shuffle / add tube)
  shuffleMode = false;
  won = false;
  undoLeft = ITEMS_CONFIG.freeUndoPerLevel;
  addedTubes = 0;
  netSteps = 0;
  totalMoves = 0;
  attemptMoves = 0;
  cookieCollected = false;
  magnetBallId: string | null = null;
  shake: CameraShake | null = null;
  praiseQueue: PraiseEvent[] = [];
  starScore = 0;
  stateVersion = 0;
  spawnActive = false;
  readonly clock: GameClock;
  readonly sched = new Scheduler();
  readonly particles = new ParticleSystem();
  readonly flyStars = newFlyStarPool();
  readonly feedback = new BehavioralFeedbackRules();
  readonly noMove = new NoMoveSystem();
  private solveToken: CancellationToken | null = null;
  private rng = new Rng(1);
  timeline: Array<{ t: number; ev: string }> = []; // QA: five-track timing log (relative to move commit)
  private timelineT0 = 0;
  inventory = { shuffle: 0, addTube: 0 };
  opts: GameOptions = { effect: FullTubeEffectId.Stopper, slowMode: false, autoImport: false, waterMode: false };

  constructor(
    private audio: AudioPort | null,
    private haptic: HapticPort | null,
    public hooks: GameHooks = {},
    clock?: GameClock,
  ) {
    this.clock = clock ?? new GameClock();
  }

  now(): number {
    return this.clock.now();
  }

  // ------------------------------------------------------------------ level lifecycle
  load(level: LevelData, opts: { magnet?: boolean; keepAddedTubes?: number } = {}): void {
    this.sched.clear();
    this.solveToken && (this.solveToken.cancelled = true);
    this.level = level;
    this.initialTubes = level.tubes.map(cloneTube);
    this.state = BoardState.from(level.tubes);
    this.rng = new Rng(level.seed ^ 0x5151);
    if (opts.magnet && !(level.flags & AdditionalModeFlags.Magnet)) {
      const tmp = { ...level, tubes: this.state.tubes };
      markMagnetBall(tmp, this.rng);
    }
    this.magnetBallId = null;
    for (const t of this.state.tubes) for (const b of t.balls) if (b.magnet) this.magnetBallId = b.id;
    this.selected = -1;
    this.reservations.clear();
    this.history = [];
    this.ballVis.clear();
    this.won = false;
    this.shuffleMode = false;
    this.undoLeft = ITEMS_CONFIG.freeUndoPerLevel;
    this.addedTubes = 0;
    this.netSteps = 0;
    this.attemptMoves = 0;
    this.cookieCollected = false;
    this.gateUntil = 0;
    this.starScore = 0;
    this.particles.clear();
    this.flyStars.releaseAll();
    this.feedback.reset();
    this.noMove.clear();
    this.hooks.onDeadlockClear?.();
    for (let i = 0; i < this.state.size; i++) if (this.state.isComplete(i)) this.feedback.excludeInitialColor(this.state.tubes[i].balls[0].color);
    for (let k = 0; k < (opts.keepAddedTubes ?? 0); k++) this.pushEmptyTube();
    this.addedTubes = opts.keepAddedTubes ?? 0;
    this.tubeVis = this.state.tubes.map(() => newTubeVis());
    for (let i = 0; i < this.state.size; i++) if (this.state.isComplete(i)) this.tubeVis[i].sealed = true;
    this.relayout(false);
    this.playSpawn();
    this.stateVersion++;
  }

  restart(): void {
    const added = 0;
    const lvl = { ...this.level, tubes: this.initialTubes.map(cloneTube) };
    this.load(lvl, { keepAddedTubes: added });
  }

  setBoardRects(normal: Rect, compact: Rect, maxD: number): void {
    this.boardRect = normal;
    this.compactRect = compact;
    this.maxD = maxD;
    if (this.state) this.relayout(false);
  }

  relayout(tween: boolean): void {
    const next = computeAdaptiveLayout(this.state.size, this.level.capacity, this.boardRect, this.compactRect, this.maxD);
    if (tween && this.layout) {
      this.prevLayout = this.layout;
      this.layoutT0 = this.now();
    } else this.prevLayout = null;
    this.layout = next;
  }

  /** interpolated layout during the 280 ms add-tube re-arrangement */
  layoutAt(now: number): BoardLayout {
    if (!this.prevLayout) return this.layout;
    const k = (now - this.layoutT0) / TIMING.addTubeLayout;
    if (k >= 1) {
      this.prevLayout = null;
      return this.layout;
    }
    const e = Easing.inOutCubic(Math.max(0, k));
    const a = this.prevLayout;
    const b = this.layout;
    const lerp = (x: number, y: number) => x + (y - x) * e;
    const D = lerp(a.D, b.D);
    const tubes = b.tubes.map((t, i) => {
      const p = a.tubes[i];
      if (!p) return t;
      return { ...t, x: lerp(p.x, t.x), y: lerp(p.y, t.y), w: lerp(p.w, t.w), h: lerp(p.h, t.h), cx: lerp(p.cx, t.cx) };
    });
    return { ...b, D, tubeW: lerp(a.tubeW, b.tubeW), tubeH: lerp(a.tubeH, b.tubeH), tubes };
  }

  private playSpawn(): void {
    const now = this.now();
    this.spawnActive = true;
    const L = this.layout;
    const cols = this.state.size;
    this.state.tubes.forEach((t, i) => {
      const tubeDelay = i * TIMING.boardSpawnTubeStagger;
      this.tubeVis[i].spawnT0 = now + tubeDelay;
      const per = Math.min(TIMING.ballSpawnStagger, (TIMING.spawnMax - TIMING.ballSpawnDur - tubeDelay) / Math.max(1, t.capacity));
      t.balls.forEach((b, slot) => {
        const p = slotCenter(L, i, slot);
        const start = now + tubeDelay + slot * Math.max(4, per);
        const from = { x: p.x, y: p.y - L.D * 0.6 };
        this.ballVis.set(b.id, {
          motion: makeMotion([
            { start: now, dur: start - now, kind: 'hold', p0: from, p1: from, ease: Easing.linear, scale: [[0, 0, 0]], layer: 1 },
            { start, dur: TIMING.ballSpawnDur, kind: 'line', p0: from, p1: p, ease: Easing.outBack, scale: [[0, 0.4, 0.4], [1, 1, 1]], layer: 1 },
          ]),
          flipT0: -1, spawn: true,
        });
      });
    });
    void cols;
    this.sched.at(now + TIMING.spawnMax, () => (this.spawnActive = false), 'spawn');
    this.sched.at(now + TIMING.spawnMax + 40, () => this.afterSettle()); // a board can start dead-locked
  }

  /** first touch skips the remaining spawn tail (impatient players never wait) */
  skipSpawn(): void {
    if (!this.spawnActive) return;
    this.spawnActive = false;
    this.sched.cancel('spawn');
    for (const v of this.ballVis.values()) if (v.spawn) {
      v.motion = null;
      v.spawn = false;
    }
    for (const tv of this.tubeVis) tv.spawnT0 = -1e9;
  }

  // ------------------------------------------------------------------ geometry helpers
  private wu(): number {
    return this.layout.D / (GEOMETRY.ballRadiusWU * 2); // px per world unit
  }

  slotPos(tube: number, slot: number, L = this.layout): Pt {
    return slotCenter(L, tube, slot);
  }

  hoverPos(tube: number, L = this.layout): Pt {
    return hoverCenter(L, tube);
  }

  validTargets(src: number): number[] {
    if (src < 0) return [];
    const out: number[] = [];
    for (let t = 0; t < this.state.size; t++) if (!this.reservations.has(t) && this.state.isLegalMove(src, t)) out.push(t);
    return out;
  }

  isReserved(i: number): boolean {
    return (this.reservations.get(i) ?? 0) > 0;
  }

  private reserve(i: number, n = 1): void {
    this.reservations.set(i, (this.reservations.get(i) ?? 0) + n);
  }

  private release(i: number): void {
    const v = (this.reservations.get(i) ?? 0) - 1;
    if (v <= 0) this.reservations.delete(i);
    else this.reservations.set(i, v);
  }

  gateActive(): boolean {
    return this.now() < this.gateUntil;
  }

  // ------------------------------------------------------------------ input (state machine)
  /** node 1/2/3/4/5/7/8 dispatcher for a confirmed tap on tube i */
  tapTube(i: number): void {
    this.skipSpawn();
    if (this.won || this.gateActive()) return;
    if (this.shuffleMode) {
      if (ShuffleRules.isTubeEligible(this.state, i) && !this.isReserved(i)) this.doShuffle(i);
      return;
    }
    if (this.isReserved(i)) return; // tube participates in a flight: frozen until landing
    if (this.selected < 0) {
      if (this.state.canSelectSource(i)) {
        this.select(i);
        if (this.noMove.stage === 'tip' && this.validTargets(i).length === 0) this.ineffective();
        if (this.opts.autoImport) {
          const tg = this.validTargets(i);
          if (tg.length === 1) this.commitMove(i, tg[0]);
        }
      } else this.invalidTap(i);
      return;
    }
    const S = this.selected;
    if (S === i) {
      this.cancelSelection();
      this.ineffective();
      return;
    }
    if (this.state.isLegalMove(S, i)) {
      this.commitMove(S, i);
      return;
    }
    if (this.state.canSelectSource(i)) {
      // seamless switch: old top drops, new top lifts — fully parallel
      this.cancelSelection();
      this.select(i);
      this.ineffective();
      return;
    }
    this.cancelSelection();
    this.invalidTap(i, true);
  }

  /** tap on empty board area */
  tapEmpty(): void {
    if (this.shuffleMode) {
      this.exitShuffleMode();
      return;
    }
    if (this.selected >= 0) this.cancelSelection();
  }

  private ineffective(): void {
    if (this.noMove.stage === 'tip') {
      const st = this.noMove.onIneffectiveTap();
      if (st === 'fullscreen') this.hooks.onDeadlock?.(this.noMove.recommended, 'fullscreen');
    }
  }

  private invalidTap(i: number, afterCancel = false): void {
    const t = this.state.tubes[i];
    const locked = !!t && (t.vine || t.curtain || (t.limitOut !== undefined && t.limitOut <= 0) || this.state.isTopFrozen(i));
    if (locked) {
      this.tubeVis[i].shakeT0 = this.now();
      this.audio?.playSfx('invalid_bump');
      this.haptic?.fire('InvalidLock');
    } else if (afterCancel) {
      this.audio?.playSfx('invalid_bump', { gainDb: -6 });
    }
    this.ineffective();
  }

  private select(i: number): void {
    const now = this.now();
    this.selected = i;
    const top = this.state.top(i)!;
    const from = this.slotPos(i, this.state.getCount(i) - 1);
    const to = this.hoverPos(i);
    const dur = this.opts.slowMode ? TIMING.selectLiftSlow : TIMING.selectLift;
    this.setMotion(top.id, [
      { start: now, dur, kind: 'line', p0: from, p1: to, ease: Easing.outCubic, scale: [[0, 0.94, 1.08], [TIMING.liftStretch / dur, 0.94, 1.08], [1, 1, 1]], layer: 50 },
    ]);
    this.audio?.playSfx('pipe_clk');
    this.haptic?.fire('SelectTube');
  }

  cancelSelection(): void {
    const i = this.selected;
    if (i < 0) return;
    this.selected = -1;
    const now = this.now();
    const top = this.state.top(i);
    if (!top) return;
    const from = this.currentPos(top.id) ?? this.hoverPos(i);
    const to = this.slotPos(i, this.state.getCount(i) - 1);
    const dur = this.opts.slowMode ? TIMING.selectLiftSlow : TIMING.cancelDrop;
    this.setMotion(top.id, [
      { start: now, dur, kind: 'line', p0: from, p1: to, ease: Easing.inQuad, layer: 50 },
      { start: now + dur, dur: 50, kind: 'hold', p0: to, p1: to, ease: Easing.linear, scale: [[0, 1.06, 0.94], [1, 1, 1]], layer: 1 },
    ]);
    this.sched.at(now + dur, () => {
      this.audio?.playSfx('ball', { gainDb: -6 });
      this.haptic?.fire('CancelMove');
    });
  }

  currentPos(id: string): Pt | null {
    const v = this.ballVis.get(id);
    if (!v?.motion) return null;
    const s = sampleMotion(v.motion, this.now());
    return { x: s.x, y: s.y };
  }

  private setMotion(id: string, segs: Seg[]): void {
    const v = this.ballVis.get(id) ?? { motion: null, flipT0: -1, spawn: false };
    v.motion = makeMotion(segs);
    v.spawn = false;
    this.ballVis.set(id, v);
  }

  private mark(ev: string): void {
    this.timeline.push({ t: Math.round(this.now() - this.timelineT0), ev });
    if (this.timeline.length > 200) this.timeline.shift();
  }

  // ------------------------------------------------------------------ move commit
  commitMove(S: number, T: number): void {
    const now = this.now();
    this.timeline = [];
    this.timelineT0 = now;
    const srcBefore = this.state.getCount(S);
    const dstBefore = this.state.getCount(T);
    const k = this.state.moveCountFor(S, T);
    const ids = this.state.tubes[S].balls.slice(srcBefore - k).reverse().map((b) => b.id); // top first
    const step = this.state.applyMove(S, T, k);
    const group: HistoryEntry = [step];
    const magnet = resolveMagnet(this.state, step);
    if (magnet) group.push(magnet);
    this.history.push(group);
    this.selected = -1;
    this.netSteps++;
    this.totalMoves++;
    this.attemptMoves++;
    this.stateVersion++;
    const stepNo = this.feedback.onMoveStarted();
    this.noMove.clear();
    this.hooks.onDeadlockClear?.();
    this.mark('commit');

    const wu = this.wu();
    const P0 = this.hoverPos(S);
    const P2 = this.hoverPos(T);
    const ctrl = { x: (P0.x + P2.x) / 2, y: Math.min(P0.y, P2.y) - TIMING.arcLiftWU * wu };
    this.reserve(S);
    this.reserve(T);
    let lastLand = now;
    ids.forEach((id, i) => {
      const depart = now + i * TIMING.stagger;
      const fromSlot = this.slotPos(S, srcBefore - 1 - i);
      const land = depart + TIMING.arc + TIMING.drop;
      lastLand = Math.max(lastLand, land);
      const slotP = this.slotPos(T, dstBefore + i);
      const segs: Seg[] = [];
      let arcFrom = P0;
      if (i === 0) {
        // the selected top ball is already hovering (or still lifting): fly from where it is
        arcFrom = this.currentPos(id) ?? P0;
      } else {
        const riseDur = Math.min(TIMING.followerRise, i * TIMING.stagger);
        segs.push({ start: now, dur: depart - riseDur - now, kind: 'hold', p0: fromSlot, p1: fromSlot, ease: Easing.linear, layer: 1 });
        segs.push({ start: depart - riseDur, dur: riseDur, kind: 'line', p0: fromSlot, p1: P0, ease: Easing.outCubic, layer: 50, scale: [[0, 0.94, 1.08], [1, 1, 1]] });
      }
      segs.push({ start: depart, dur: TIMING.arc, kind: 'quad', p0: arcFrom, ctrl, p1: P2, ease: Easing.inOutSine, layer: 50 });
      segs.push({ start: depart + TIMING.arc, dur: TIMING.drop, kind: 'line', p0: P2, p1: slotP, ease: Easing.inQuad, layer: 50 });
      const [a, b, c] = TIMING.landSquash;
      const sq = a + b + c;
      segs.push({ start: land, dur: sq, kind: 'hold', p0: slotP, p1: slotP, ease: Easing.linear, layer: 1, scale: [[0, 1.1, 0.88], [a / sq, 1.1, 0.88], [(a + b) / sq, 0.97, 1.04], [1, 1, 1]] });
      this.setMotion(id, segs);
      this.sched.at(land, () => {
        this.audio?.playLand();
        this.haptic?.fire('MoveLand');
        this.mark(`land:${i}`);
        if (this.opts.waterMode) this.splash(T, dstBefore + i);
      });
    });
    this.audio?.playSfx('pipe_clk', { gainDb: -4 });
    this.mark('pipe_clk');

    // source-side reactions when the last ball has left the source mouth
    const lastDepart = now + (k - 1) * TIMING.stagger;
    if (step.limitOutTubeId !== undefined) {
      const tv = this.tubeVis[S];
      this.sched.at(lastDepart, () => {
        tv.limitPeelT0 = this.now();
        tv.limitPeelStage = this.state.tubes[S].limitOut ?? 0;
        this.audio?.playSfx(tv.limitPeelStage <= 0 ? 'limit_vine_break' : 'vine', { gainDb: tv.limitPeelStage <= 0 ? 0 : -8 });
      });
    }
    this.flipReveals(step.revealedQuestionBallIds, lastDepart);
    if (step.thawedFrozenDeltas.length) {
      this.sched.at(lastLand, () => {
        this.audio?.playSfx('ice_crack');
        for (const d of step.thawedFrozenDeltas) this.iceChips(d.ballId);
      });
    }

    this.sched.at(lastLand, () => {
      this.release(S);
      this.release(T);
      this.mark('release');
    });
    let settle = lastLand;
    if (magnet) settle = this.playMagnet(magnet, T, lastLand);
    const completedStep = magnet?.wasTargetCompletedAfter ? magnet : step.wasTargetCompletedAfter ? step : null;
    if (completedStep) this.onTubeComplete(T, settle, stepNo, completedStep);
    this.hooks.onMoveCommitted?.();
    this.sched.at(settle + 30, () => this.afterSettle());
  }

  private flipReveals(ids: string[], at: number): void {
    if (!ids.length) return;
    this.sched.at(at, () => {
      for (const id of ids) {
        const v = this.ballVis.get(id) ?? { motion: null, flipT0: -1, spawn: false };
        v.flipT0 = this.now();
        this.ballVis.set(id, v);
      }
      this.audio?.playSfx('pipe_clk', { pitch: 1.15 });
      for (const id of ids) {
        const p = this.ballRestPos(id);
        if (p) this.particles.burst('star', p.x, p.y, PARTICLES.questionStars, ['#FFFFFF', '#FFE98A'], 90, 360, 420, 7, 0);
      }
    });
  }

  ballRestPos(id: string): Pt | null {
    for (let i = 0; i < this.state.size; i++) {
      const s = this.state.tubes[i].balls.findIndex((b) => b.id === id);
      if (s >= 0) return this.slotPos(i, s);
    }
    return null;
  }

  private iceChips(id: string): void {
    const p = this.ballRestPos(id);
    if (!p) return;
    this.particles.burst('chip', p.x, p.y, PARTICLES.iceChips, ['rgba(220,240,255,0.9)', 'rgba(170,210,255,0.8)'], 160, 300, TIMING.iceCrack, 6, 600);
  }

  private splash(tube: number, slot: number): void {
    const p = this.slotPos(tube, slot);
    const c = BALL_COLORS[this.state.tubes[tube].balls[slot]?.color ?? 1]?.rim ?? '#9cf';
    this.particles.burst('drop', p.x, p.y - this.layout.D * 0.4, 8, [c, '#ffffff'], 140, 120, TIMING.waterSplash, 5, 700);
    this.audio?.playSfx('water_splash', { gainDb: -6 });
  }

  /** magnet: portal 220 ms, then each pulled ball teleports (360 ms, 70 ms stagger) behind an input gate */
  private playMagnet(m: RecordStep, T: number, at: number): number {
    const snap = m.magnetSnapshot ?? [];
    const end = at + TIMING.magnetPortal + (snap.length - 1) * TIMING.magnetStagger + TIMING.magnetTeleport;
    this.gateUntil = Math.max(this.gateUntil, end + 60); // MagnetTeleportInputGate
    const dstBase = this.state.getCount(T) - snap.length;
    for (const s of snap) this.reserve(s.fromTube);
    this.reserve(T);
    this.sched.at(at, () => {
      this.tubeVis[T].magnetPortalT0 = this.now();
      for (const s of snap) this.tubeVis[s.fromTube].magnetPortalT0 = this.now();
      this.audio?.playSfx('add_pipe', { pitch: 0.6, gainDb: -4 });
    });
    snap.forEach((s, k) => {
      const t0 = at + TIMING.magnetPortal + k * TIMING.magnetStagger;
      const from = this.slotPos(s.fromTube, s.fromSlot);
      const to = this.slotPos(T, dstBase + k);
      const half = TIMING.magnetTeleport / 2;
      this.setMotion(s.ballId, [
        { start: at, dur: t0 - at, kind: 'hold', p0: from, p1: from, ease: Easing.linear, layer: 1 },
        { start: t0, dur: half, kind: 'hold', p0: from, p1: from, ease: Easing.linear, layer: 50, scale: [[0, 1, 1], [1, 0.05, 0.05]] },
        { start: t0 + half, dur: half, kind: 'line', p0: { x: to.x, y: to.y - this.layout.D }, p1: to, ease: Easing.outBack, layer: 50, scale: [[0, 0.05, 0.05], [1, 1, 1]] },
      ]);
      this.sched.at(t0 + TIMING.magnetTeleport, () => this.audio?.playLand());
    });
    this.sched.at(end, () => {
      for (const s of snap) this.release(s.fromTube);
      this.release(T);
      this.audio?.playSfx('pipe_success', { gainDb: -6 });
      this.startShake(CAMERA_SHAKE.tubeComplete);
    });
    this.flipReveals(m.revealedQuestionBallIds.filter((id) => !snap.some((s) => s.ballId === id)), at + TIMING.magnetPortal);
    return end;
  }

  /** full-tube celebration aligned to the landing frame (+200 / +360 ms contact frame) */
  private onTubeComplete(T: number, landAt: number, stepNo: number, step: RecordStep): void {
    const effect = this.opts.effect;
    const delay = TIMING.fullEffectDelay[effect] ?? 360;
    const tv = this.tubeVis[T];
    const color = this.state.tubes[T].balls[0]?.color ?? 1;
    const def = BALL_COLORS[color];
    const sealedCount = this.state.tubes.filter((_, i) => this.state.isComplete(i)).length;
    const colorTubes = this.level.colors;
    const ev = this.feedback.onTubeFull(stepNo, color, sealedCount / Math.max(1, colorTubes));
    this.sched.at(landAt, () => {
      tv.glowT0 = this.now();
      tv.sealT0 = effect === FullTubeEffectId.None ? -1e9 : this.now();
      tv.sealed = true;
      this.audio?.playSfx('pipe_success');
      this.mark('pipe_success');
    });
    this.sched.at(landAt + delay, () => {
      const L = this.layout;
      const t = L.tubes[T];
      const mouth = { x: t.cx, y: t.y };
      const wu = this.wu();
      if (effect === FullTubeEffectId.Stopper) {
        this.particles.burst('confetti', mouth.x, mouth.y, PARTICLES.stopper.confetti, [def.center, def.highlight, def.rim, '#FFFFFF', '#FFD84A'], 4.2 * wu, PARTICLES.stopper.spreadDeg, PARTICLES.stopper.life, L.D * 0.28, 520);
        this.particles.burst('star', mouth.x, mouth.y, PARTICLES.stopper.stars, ['#FFFFFF', '#FFF2A8'], 3.2 * wu, 90, PARTICLES.stopper.life, L.D * 0.32, 200);
      } else if (effect === FullTubeEffectId.Candle) {
        this.particles.burst('spark', mouth.x, mouth.y - L.D * 0.6, PARTICLES.candle.sparks, ['#FFC861', '#FF9B3D', '#FFE9A8'], 1.4 * wu, 50, PARTICLES.candle.life, L.D * 0.16, -60);
      } else {
        this.particles.burst('star', mouth.x, mouth.y, PARTICLES.none.count, [def.center, def.highlight, '#FFFFFF'], PARTICLES.none.speedWU * wu, 80, PARTICLES.none.life, L.D * 0.3, -PARTICLES.none.gravityWU * wu * 0.4);
      }
      this.haptic?.fire('TubeComplete');
      this.startShake(CAMERA_SHAKE.tubeComplete);
      this.mark(`contact:${effect}`);
      // curtains / vines opened by this completion
      for (const c of step.unlockedCurtainTubeIds) {
        this.tubeVis[c].curtainOpenT0 = this.now();
        this.audio?.playSfx('curtain_open');
        const ct = L.tubes[c];
        this.particles.burst('dust', ct.cx, ct.y + ct.h * 0.3, 14, ['#FFD86B', '#FFF1B8'], 60, 160, 900, 4, 140);
      }
      for (const v of step.unlockedVineTubeIds) {
        this.tubeVis[v].vineBreakT0 = this.now();
        this.audio?.playSfx('vine');
        const vt = L.tubes[v];
        this.particles.burst('leaf', vt.cx, vt.y + vt.h * 0.4, 12, ['#5E7A2A', '#7D9A3A', '#45601F'], 120, 220, TIMING.vineBreak + 400, L.D * 0.3, 260);
      }
    });
    if (ev) {
      if (ev.praise) {
        this.sched.at(landAt + TIMING.praiseAt, () => {
          this.hooks.onPraise?.(ev);
          this.mark(`praise:${ev.word}`);
        });
        this.sched.at(landAt + TIMING.voiceAt, () => {
          this.audio?.playVoice(ev.voice);
          this.mark(`voice:${ev.voice}`);
        });
      }
      this.sched.at(landAt + TIMING.flyStarsAt, () => this.emitFlyStars(T, ev.stars));
    }
    if (cookieTriggered(this.state, step, this.level.cookieColor, this.cookieCollected)) {
      this.cookieCollected = true;
      this.sched.at(landAt + delay + 140, () => {
        this.audio?.playSfx('collect_coin');
        this.hooks.onCookie?.(color);
      });
    }
    if (this.state.isWin()) {
      this.won = true;
      this.gateUntil = Infinity;
      this.sched.at(landAt + TIMING.settlementDelay, () => {
        this.mark('win');
        const W = this.boardRect;
        for (let i = 0; i < 4; i++) {
          this.particles.burst('confetti', W.x + (W.w * (i + 0.5)) / 4, W.y + W.h * 0.15, 30, ['#FF6FD8', '#5FD0FF', '#FFD84A', '#7CF29A', '#FF9A3C', '#FFFFFF'], 520, 120, 1600, 9, 520);
        }
        this.audio?.playSfx('success');
        this.haptic?.fire('LevelWin');
        this.startShake(CAMERA_SHAKE.levelWin);
        this.hooks.onWin?.();
      });
    }
  }

  private emitFlyStars(T: number, n: number): void {
    const target = this.hooks.hudStarTarget?.();
    if (!target) return;
    const t = this.layout.tubes[T];
    const now = this.now();
    const cxScreen = this.boardRect.x + this.boardRect.w / 2;
    for (let k = 0; k < n; k++) {
      const s = this.flyStars.acquire();
      if (!s) break;
      s.x0 = t.cx;
      s.y0 = t.y;
      s.x1 = target.x;
      s.y1 = target.y;
      const side = k % 2 === 0 ? 1 : -1;
      s.cx = (s.x0 + s.x1) / 2 + (cxScreen - (s.x0 + s.x1) / 2) * 0.3 + side * 140 * 0.5;
      s.cy = Math.min(s.y0, s.y1) - 60 + k * 20;
      s.t0 = now + k * TIMING.flyStarStagger;
      s.dur = TIMING.flyStar;
      s.onArrive = () => {
        this.starScore += 1;
        this.hooks.onStarArrive?.(this.starScore);
      };
    }
  }

  startShake(c: { ampWU: number; step: number; dur: number }): void {
    this.shake = { t0: this.now(), dur: c.dur, ampPx: c.ampWU * this.wu(), step: c.step };
  }

  /** camera offset: stepwise; exactly 0 once the shake is over (zero drift) */
  shakeOffset(now: number): Pt {
    const s = this.shake;
    if (!s) return { x: 0, y: 0 };
    const e = now - s.t0;
    if (e >= s.dur || e < 0) {
      if (e >= s.dur) this.shake = null;
      return { x: 0, y: 0 };
    }
    const n = Math.floor(e / s.step);
    const sign = n % 2 === 0 ? 1 : -1;
    return { x: 0, y: sign * s.ampPx * (1 - e / s.dur) };
  }

  private afterSettle(): void {
    if (this.won || this.reservations.size > 0) return;
    this.checkDeadlock();
  }

  // ------------------------------------------------------------------ deadlock
  checkDeadlock(): void {
    if (this.won) return;
    this.solveToken && (this.solveToken.cancelled = true);
    const token: CancellationToken = { cancelled: false };
    this.solveToken = token;
    const version = this.stateVersion;
    const zero = this.state.legalMoves().length === 0;
    if (zero) {
      this.enterDeadlock('ZeroLegalMoves', version);
      return;
    }
    void BallSortSolver.solveAsync(this.state, token).then((r) => {
      if (!r || token.cancelled || version !== this.stateVersion) return;
      this.lastSolve = r.status;
      if (r.status === 'ExhaustedUnsolvable') this.enterDeadlock(r.status, version);
    });
  }

  lastSolve: SolveStatus | null = null;

  private enterDeadlock(status: SolveStatus, version: number): void {
    this.lastSolve = status;
    const d = NoMoveSystem.decide(status);
    if (!d.trigger) return;
    this.sched.at(this.now() + d.delayMs, () => {
      if (version !== this.stateVersion || this.won) return;
      const rec = NoMoveSystem.recommend(this.canAddTube() && this.inventory.addTube >= 0, ShuffleRules.hasAnyEligible(this.state), this.history.length > 0);
      this.noMove.enter(rec);
      this.hooks.onDeadlock?.(rec, 'tip');
    });
  }

  // ------------------------------------------------------------------ items
  canUndo(): boolean {
    return this.history.length > 0 && !this.won;
  }

  undo(): boolean {
    if (!this.canUndo() || this.gateActive() || this.reservations.size > 0) return false;
    if (this.undoLeft <= 0) {
      this.hooks.onNeedRewarded?.('undo');
      return false;
    }
    if (this.selected >= 0) this.cancelSelection();
    const group = this.history.pop()!;
    const now = this.now();
    this.undoLeft--;
    this.netSteps = Math.max(0, this.netSteps - 1);
    this.stateVersion++;
    this.feedback.onUndo();
    this.noMove.clear();
    this.hooks.onDeadlockClear?.();
    this.audio?.playSfx('undo');
    for (let g = group.length - 1; g >= 0; g--) {
      const step = group[g];
      if (step.kind === 'magnet') {
        const snap = step.magnetSnapshot ?? [];
        const T = step.toTube;
        const ids = snap.map((s) => s.ballId);
        const fromPos = ids.map((id) => this.ballRestPos(id)!);
        undoMagnet(this.state, step, this.magnetBallId);
        ids.forEach((id, k) => {
          const to = this.ballRestPos(id)!;
          this.setMotion(id, [{ start: now, dur: 240, kind: 'line', p0: fromPos[k] ?? to, p1: to, ease: Easing.inOutCubic, layer: 50 }]);
        });
        if (step.wasTargetCompletedAfter) this.unseal(T, now);
        this.reserve(T);
        this.sched.at(now + 240, () => this.release(T));
      } else if (step.kind === 'shuffle') {
        const i = step.fromTube;
        const fromPos = this.state.tubes[i].balls.map((b) => ({ id: b.id, p: this.ballRestPos(b.id)! }));
        ShuffleRules.undoShuffle(this.state, step);
        this.inventory.shuffle += 0; // never refund the consumed item
        for (const f of fromPos) {
          const to = this.ballRestPos(f.id)!;
          this.setMotion(f.id, [{ start: now, dur: 240, kind: 'spiral', p0: f.p, p1: to, ctrl: { x: this.layout.D * 0.3, y: this.layout.D * 0.4 }, ease: Easing.inOutCubic, layer: 50 }]);
        }
        if (step.wasTargetCompletedAfter) this.unseal(i, now);
      } else {
        this.undoMoveVisual(step, now, g === group.length - 1 ? 0 : TIMING.undoLift + TIMING.undoArc + TIMING.undoDrop);
      }
      for (const c of step.unlockedCurtainTubeIds) this.tubeVis[c].curtainOpenT0 = -1e9;
      for (const v of step.unlockedVineTubeIds) this.tubeVis[v].vineBreakT0 = -1e9;
    }
    this.hooks.onItemsChanged?.();
    return true;
  }

  /** reverse flight at 75 % speed: lift 75 + arc 90 + drop 75 = 240 ms, 30 ms stagger */
  private undoMoveVisual(step: RecordStep, now: number, delay: number): void {
    const S = step.toTube; // balls fly back from target
    const T = step.fromTube;
    const k = step.count;
    const srcBefore = this.state.getCount(S);
    const ids = this.state.tubes[S].balls.slice(srcBefore - k).reverse().map((b) => b.id);
    this.state.undoMove(step);
    const dstBefore = this.state.getCount(T) - k;
    const wu = this.wu();
    const P0 = this.hoverPos(S);
    const P2 = this.hoverPos(T);
    const ctrl = { x: (P0.x + P2.x) / 2, y: Math.min(P0.y, P2.y) - TIMING.arcLiftWU * wu };
    this.reserve(S);
    this.reserve(T);
    const t0 = now + delay;
    let last = t0;
    // the balls must re-enter T bottom-first: the last ball that left T (top of S) lands deepest
    ids.forEach((id, i) => {
      const start = t0 + i * TIMING.undoStagger;
      const from = this.slotPos(S, srcBefore - 1 - i);
      const to = this.slotPos(T, dstBefore + (k - 1 - i));
      const land = start + TIMING.undoLift + TIMING.undoArc + TIMING.undoDrop;
      last = Math.max(last, land);
      this.setMotion(id, [
        { start: now, dur: start - now, kind: 'hold', p0: from, p1: from, ease: Easing.linear, layer: 1 },
        { start, dur: TIMING.undoLift, kind: 'line', p0: from, p1: P0, ease: Easing.outCubic, layer: 50 },
        { start: start + TIMING.undoLift, dur: TIMING.undoArc, kind: 'quad', p0: P0, ctrl, p1: P2, ease: Easing.inOutSine, layer: 50 },
        { start: start + TIMING.undoLift + TIMING.undoArc, dur: TIMING.undoDrop, kind: 'line', p0: P2, p1: to, ease: Easing.inQuad, layer: 50 },
      ]);
    });
    if (step.wasTargetCompletedAfter) this.unseal(S, now);
    // re-hidden question balls flip back to "?" when the first returning ball lands
    if (step.revealedQuestionBallIds.length) {
      this.sched.at(t0 + TIMING.undoLift + TIMING.undoArc + TIMING.undoDrop, () => {
        for (const id of step.revealedQuestionBallIds) {
          const v = this.ballVis.get(id) ?? { motion: null, flipT0: -1, spawn: false };
          v.flipT0 = this.now();
          this.ballVis.set(id, v);
        }
      });
    }
    if (step.limitOutTubeId !== undefined) this.tubeVis[step.limitOutTubeId].limitPeelStage = this.state.tubes[step.limitOutTubeId].limitOut ?? 0;
    this.sched.at(last, () => {
      this.release(S);
      this.release(T);
      this.audio?.playSfx('ball', { gainDb: -4 });
    });
    this.sched.at(last + 30, () => this.afterSettle());
  }

  private unseal(T: number, now: number): void {
    const tv = this.tubeVis[T];
    if (!tv.sealed) return;
    tv.sealed = false;
    tv.unsealT0 = now; // cork pops out in 133 ms
    tv.sealT0 = -1e9;
  }

  canAddTube(): boolean {
    return this.addedTubes < ITEMS_CONFIG.addTubeLimitPerLevel && this.state.size < 15 + 2;
  }

  private pushEmptyTube(): void {
    this.state.tubes.push({ id: this.state.size, capacity: this.level.capacity, balls: [], temp: true });
  }

  /** returns false when blocked (limit / inventory) */
  addTube(free = false): boolean {
    if (this.won || this.gateActive()) return false;
    if (!this.canAddTube()) {
      this.hooks.onToast?.('Tube limit reached for this level');
      return false;
    }
    if (!free && this.inventory.addTube <= 0) {
      this.hooks.onNeedRewarded?.('addTube');
      return false;
    }
    if (!free) this.inventory.addTube--;
    if (this.selected >= 0) this.cancelSelection();
    const now = this.now();
    this.pushEmptyTube();
    this.addedTubes++;
    this.tubeVis.push(newTubeVis());
    this.relayout(true);
    this.tubeVis[this.tubeVis.length - 1].popT0 = now + (TIMING.addTubeTotal - TIMING.addTubePop);
    this.gateUntil = now + TIMING.addTubeTotal;
    // in-flight / resting balls follow the tween automatically (rest positions use layoutAt)
    this.audio?.playSfx('add_pipe');
    this.stateVersion++;
    this.noMove.clear();
    this.hooks.onDeadlockClear?.();
    this.hooks.onItemsChanged?.();
    this.sched.at(now + TIMING.addTubeTotal + 20, () => this.afterSettle());
    return true;
  }

  enterShuffleMode(): boolean {
    if (this.won || this.gateActive()) return false;
    if (!ShuffleRules.hasAnyEligible(this.state)) {
      this.hooks.onToast?.('No tube can be shuffled right now');
      return false; // never charge, never open an ad
    }
    if (this.inventory.shuffle <= 0) {
      this.hooks.onNeedRewarded?.('shuffle');
      return false;
    }
    if (this.selected >= 0) this.cancelSelection();
    this.shuffleMode = true;
    this.hooks.onShuffleMode?.(true);
    return true;
  }

  exitShuffleMode(): void {
    if (!this.shuffleMode) return;
    this.shuffleMode = false;
    this.hooks.onShuffleMode?.(false);
  }

  private doShuffle(i: number): void {
    const order = ShuffleRules.tryPlanShuffle(this.state, i, this.rng);
    if (!order) return;
    const now = this.now();
    const before = new Map(this.state.tubes[i].balls.map((b, s) => [b.id, this.slotPos(i, s)]));
    const step = ShuffleRules.applyShuffle(this.state, i, order);
    this.history.push([step]);
    this.inventory.shuffle--;
    this.stateVersion++;
    this.exitShuffleMode();
    const start = now + TIMING.shuffleScrimFade;
    this.tubeVis[i].shuffleT0 = start;
    this.gateUntil = start + TIMING.shuffle + 40;
    this.reserve(i);
    this.state.tubes[i].balls.forEach((b, s) => {
      const from = before.get(b.id)!;
      const to = this.slotPos(i, s);
      const frozen = (b.ice ?? 0) > 0;
      this.setMotion(b.id, [
        { start: now, dur: TIMING.shuffleScrimFade, kind: 'hold', p0: from, p1: from, ease: Easing.linear, layer: 1 },
        frozen
          ? { start, dur: TIMING.shuffle, kind: 'hold', p0: from, p1: from, ease: Easing.linear, layer: 1 }
          : { start: start + s * 40, dur: TIMING.shuffle - s * 40, kind: 'spiral', p0: from, p1: to, ctrl: { x: this.layout.D * 0.35, y: this.layout.D * 0.5 }, ease: Easing.inOutCubic, layer: 50 },
      ]);
    });
    this.flipReveals(step.revealedQuestionBallIds, start + TIMING.shuffle);
    this.sched.at(start + TIMING.shuffle, () => {
      this.release(i);
      this.audio?.playSfx('ball');
      this.haptic?.fire('MoveLand');
      if (step.wasTargetCompletedAfter) this.onTubeComplete(i, this.now(), this.feedback.onMoveStarted(), step);
    });
    this.noMove.clear();
    this.hooks.onDeadlockClear?.();
    this.hooks.onItemsChanged?.();
    this.sched.at(start + TIMING.shuffle + 40, () => this.afterSettle());
  }

  // ------------------------------------------------------------------ per-frame
  update(dtMs: number): void {
    const now = this.now();
    this.sched.tick(now);
    this.particles.update(dtMs);
    for (const s of this.flyStars.items) {
      if (!s.active) continue;
      if (now >= s.t0 + s.dur) {
        s.active = false;
        const cb = s.onArrive;
        s.onArrive = null;
        cb?.();
      }
    }
  }

  /** QA: expose sealing delays from config for verification */
  static sealDelayMs(effect: FullTubeEffectId): number {
    return Math.round((effect === FullTubeEffectId.None ? TUBE_DELAYS_S.none : effect === FullTubeEffectId.Candle ? TUBE_DELAYS_S.candle : TUBE_DELAYS_S.stopper) * 1000);
  }

  isSpecified(): boolean {
    return this.level.mode === GameMode.Specified;
  }
}
