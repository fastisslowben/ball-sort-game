import { BoardState } from '../core/boardState';
import {
  BALL_COLOR_MAP,
  GAMEPLAY_LIMITS,
  TIMING,
} from '../core/constants';
import { generateLevel } from '../core/levelGenerator';
import { getEligibleShuffleTubes, tryPlanShuffle } from '../core/shuffleRules';
import {
  ActiveLevelSnapshot,
  AdditionalModeFlags,
  BallInstance,
  BoardLayoutMetrics,
  FullTubeEffectId,
  GameMode,
  LevelConfig,
  RecordStep,
  SaveData,
} from '../core/types';
import { AudioSystem, VoiceKey } from './audioSystem';
import { BehavioralFeedbackRules } from './behavioralFeedback';
import { HapticSystem } from './hapticSystem';
import { computeBoardLayout, getBallSlotY } from './layoutEngine';
import { NoMoveSnapshot, NoMoveSystem } from './noMoveSystem';
import { VfxSystem } from '../renderer/vfxPools';

export interface FlightBallAnim {
  ball: BallInstance;
  fromTube: number;
  toTube: number;
  fromSlot: number;
  toSlot: number;
  startX: number;
  startY: number;
  fromTopY: number;
  toTopY: number;
  endX: number;
  endY: number;
  delayMs: number;
  elapsedMs: number;
  liftMs: number;
  arcMs: number;
  dropMs: number;
  bounceMs: number;
  landedNotified: boolean;
  isUndo: boolean;
  isMagnet: boolean;
  onLand?: () => void;
  onComplete?: () => void;
}

export interface TubeAnimState {
  shakeElapsedMs: number;
  shakeDurationMs: number;
  fullPulseElapsedMs: number;
  corkProgress: number;       // 0 = absent, 0..1 appearing, 1 = sealed
  corkAnimState: 'none' | 'appearing' | 'sealed' | 'disappearing';
  corkElapsedMs: number;
  candleElapsedMs: number;
  shuffleElapsedMs: number;
  shuffleActive: boolean;
  curtainOpenElapsedMs: number;
  curtainAnimating: boolean;
  vineBreakElapsedMs: number;
  vineAnimating: boolean;
  addBounceElapsedMs: number;
  addBounceActive: boolean;
}

export interface QuestionFlipAnim {
  ballId: string;
  elapsedMs: number;
  durationMs: number;
  revealing: boolean;
}

export interface GameControllerCallbacks {
  onHudUpdate: () => void;
  onToast: (message: string) => void;
  onNoMoveChange: (snap: NoMoveSnapshot) => void;
  onLevelComplete: (summary: LevelWinSummary) => void;
  onFortuneCookieTriggered: (colorId: number) => void;
  onHudStarArrive: () => void;
  onSaveRequested: () => void;
}

export interface LevelWinSummary {
  levelId: number;
  mode: GameMode;
  dailyDateKey?: string;
  levelSessionId: string;
  moves: number;
  elapsedMs: number;
  starsEarned: number;
  coinsEarned: number;
  isHard: boolean;
}

/**
 * Core Game Controller implementing:
 * - Full 9-node Gesture State Machine (design_spec 5.2)
 * - InFlightReservation non-blocking parallel multi-tube queue
 * - First-Pointer-Wins multi-touch isolation + 24px drag cancel
 * - Atomic RecordStep Undo (restores hidden ?, ice, vine, curtain, limitOut, shuffle, magnet, cork pop-off)
 * - Magnet teleportation with input gate
 * - 1400ms pure-board settlement delay before Victory modal
 */
export class GameController {
  public board: BoardState = new BoardState([]);
  public levelConfig: LevelConfig | null = null;
  public layout: BoardLayoutMetrics = computeBoardLayout(375, 812, [4, 4]);

  public selectedTube: number | null = null;
  public selectAnimProgress = 0; // 0..1 for lifted ball
  public cancelDropAnim: {
    tubeIndex: number;
    ball: BallInstance;
    slotIndex: number;
    elapsedMs: number;
    durationMs: number;
  } | null = null;

  public inFlightAnims: FlightBallAnim[] = [];
  public tubeAnims: TubeAnimState[] = [];
  public questionFlips = new Map<string, QuestionFlipAnim>();

  // InFlightReservation tracking: tubes currently participating in an active flight or special anim
  public reservedSourceTubes = new Map<number, number>(); // tubeIdx -> active flight count
  public reservedTargetTubes = new Map<number, number>(); // tubeIdx -> active flight count
  public globalInputLocked = false; // P1 Gate for Shuffle / Magnet / AddTube / Victory

  public shuffleSelectionMode = false;
  public spawnAnimElapsedMs = 0;
  public spawnAnimActive = false;

  // Gameplay counters
  public undoStack: RecordStep[] = [];
  public undoRemaining: number = GAMEPLAY_LIMITS.FREE_UNDOS_PER_LEVEL;
  public extraTubesAdded = 0;
  public startedSteps = 0;
  public elapsedMs = 0;
  public isPaused = false;
  public isLevelFinished = false;
  public cookieCollected = false;
  public levelSessionId = '';

  // Pointer isolation (Node 9: First-Pointer-Wins)
  private activePointerId: number | null = null;
  private pointerDownX = 0;
  private pointerDownY = 0;
  private pointerDownTube: number | null = null;

  // Services
  public readonly feedback = new BehavioralFeedbackRules();
  public readonly noMove = new NoMoveSystem();
  public readonly vfx: VfxSystem;
  private readonly audio: AudioSystem;
  private readonly haptics: HapticSystem;
  private readonly callbacks: GameControllerCallbacks;
  private getSave: () => SaveData;
  private settlementTimerId: number | null = null;
  private scheduledFxTimers: number[] = [];

  // Target coordinates for HUD flying stars
  public hudStarTargetX = 320;
  public hudStarTargetY = 74;

  constructor(
    vfx: VfxSystem,
    audio: AudioSystem,
    haptics: HapticSystem,
    getSave: () => SaveData,
    callbacks: GameControllerCallbacks
  ) {
    this.vfx = vfx;
    this.audio = audio;
    this.haptics = haptics;
    this.getSave = getSave;
    this.callbacks = callbacks;
    this.noMove.setListener((snap) => this.callbacks.onNoMoveChange(snap));
  }

  public startLevel(config: LevelConfig, restoreSnapshot?: ActiveLevelSnapshot): void {
    this.clearTimers();
    this.levelConfig = config;
    this.vfx.clearAll();
    this.feedback.reset();
    this.noMove.clear();

    this.selectedTube = null;
    this.selectAnimProgress = 0;
    this.cancelDropAnim = null;
    this.inFlightAnims = [];
    this.questionFlips.clear();
    this.reservedSourceTubes.clear();
    this.reservedTargetTubes.clear();
    this.globalInputLocked = false;
    this.shuffleSelectionMode = false;
    this.isPaused = false;
    this.isLevelFinished = false;

    if (restoreSnapshot) {
      this.board = new BoardState(
        restoreSnapshot.tubes.map((t) => ({
          ...t,
          balls: t.balls.map((b) => ({ ...b })),
        }))
      );
      this.undoStack = restoreSnapshot.undoStack.map((s) => ({ ...s }));
      this.undoRemaining = restoreSnapshot.undoRemaining;
      this.extraTubesAdded = restoreSnapshot.extraTubesAdded;
      this.startedSteps = restoreSnapshot.startedSteps;
      this.elapsedMs = restoreSnapshot.elapsedMs;
      this.cookieCollected = restoreSnapshot.cookieCollected;
      this.levelSessionId = restoreSnapshot.levelSessionId;
    } else {
      this.board = new BoardState(
        config.initialTubes.map((t) => ({
          ...t,
          balls: t.balls.map((b) => ({ ...b })),
        }))
      );
      this.undoStack = [];
      this.undoRemaining = GAMEPLAY_LIMITS.FREE_UNDOS_PER_LEVEL;
      this.extraTubesAdded = 0;
      this.startedSteps = 0;
      this.elapsedMs = 0;
      this.cookieCollected = false;
      this.levelSessionId = `sess_${config.mode}_${config.levelId}_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
    }

    this.tubeAnims = this.board.tubes.map((t) => this.createTubeAnim(t.isCompleted));
    this.spawnAnimElapsedMs = 0;
    this.spawnAnimActive = !restoreSnapshot;

    this.recomputeLayout(this.layout.viewportWidth, this.layout.viewportHeight);
    this.persistActiveSnapshot();
    this.callbacks.onHudUpdate();
  }

  public startMainlineLevel(
    levelId: number,
    opts?: {
      mode?: GameMode;
      dailyDateKey?: string;
      overrideCapacity?: number;
      overrideColorCount?: number;
      overrideEmptyTubes?: number;
      overrideFlags?: number;
      extraFlags?: number;
      seedOffset?: number;
    }
  ): void {
    const save = this.getSave();
    let extraFlags = opts?.extraFlags ?? AdditionalModeFlags.None;
    // Winning Streak 3-win Magnet reward auto-activates on mainline level!
    if (
      (opts?.mode ?? GameMode.Normal) === GameMode.Normal &&
      save.winningStreak.magnetActiveForNext &&
      opts?.overrideFlags === undefined
    ) {
      extraFlags |= AdditionalModeFlags.Magnet;
    }
    const config = generateLevel({
      levelId,
      mode: opts?.mode ?? GameMode.Normal,
      dailyDateKey: opts?.dailyDateKey,
      overrideCapacity: opts?.overrideCapacity,
      overrideColorCount: opts?.overrideColorCount,
      overrideEmptyTubes: opts?.overrideEmptyTubes,
      overrideFlags: opts?.overrideFlags,
      extraFlags,
      seedOffset: opts?.seedOffset,
    });
    this.startLevel(config);
  }

  public recomputeLayout(vw: number, vh: number, bannerVisible = true): void {
    const caps = this.board.tubes.map((t) => t.capacity);
    this.layout = computeBoardLayout(vw, vh, caps.length > 0 ? caps : [4, 4], bannerVisible);
    this.hudStarTargetX = vw - 62;
    this.hudStarTargetY = this.layout.topBarHeight + 28;
  }

  private createTubeAnim(isCompleted: boolean): TubeAnimState {
    return {
      shakeElapsedMs: 0,
      shakeDurationMs: 0,
      fullPulseElapsedMs: 0,
      corkProgress: isCompleted ? 1 : 0,
      corkAnimState: isCompleted ? 'sealed' : 'none',
      corkElapsedMs: 0,
      candleElapsedMs: 0,
      shuffleElapsedMs: 0,
      shuffleActive: false,
      curtainOpenElapsedMs: 0,
      curtainAnimating: false,
      vineBreakElapsedMs: 0,
      vineAnimating: false,
      addBounceElapsedMs: 0,
      addBounceActive: false,
    };
  }

  // ==================== 9-NODE POINTER GESTURE FSM ====================

  public onPointerDown(pointerId: number, x: number, y: number): void {
    this.audio.unlock();
    // Node 9: First-Pointer-Wins multi-touch isolation
    if (this.activePointerId !== null) return;
    if (this.isPaused || this.isLevelFinished || this.globalInputLocked) return;

    // Skip remaining board spawn animation immediately on first touch (vfx_spec 2.1)
    if (this.spawnAnimActive) {
      this.spawnAnimActive = false;
      this.spawnAnimElapsedMs = 9999;
    }

    this.activePointerId = pointerId;
    this.pointerDownX = x;
    this.pointerDownY = y;
    this.pointerDownTube = this.hitTestTube(x, y);
  }

  public onPointerMove(pointerId: number, x: number, y: number): void {
    if (pointerId !== this.activePointerId) return;
    // Node 6: Slide > 24 CSS px cancels tap
    const dist = Math.hypot(x - this.pointerDownX, y - this.pointerDownY);
    if (dist > TIMING.DRAG_CANCEL_PX) {
      this.pointerDownTube = null;
    }
  }

  public onPointerUp(pointerId: number, x: number, y: number): void {
    if (pointerId !== this.activePointerId) return;
    this.activePointerId = null;

    if (this.isPaused || this.isLevelFinished || this.globalInputLocked) return;
    const dist = Math.hypot(x - this.pointerDownX, y - this.pointerDownY);
    if (dist > TIMING.DRAG_CANCEL_PX) return;

    const hitTube = this.hitTestTube(x, y);
    if (hitTube === null || hitTube !== this.pointerDownTube) {
      // Tapping empty space cancels shuffle mode or current selection
      if (this.shuffleSelectionMode) {
        this.cancelShuffleSelection();
      } else if (this.selectedTube !== null) {
        this.cancelSelection();
      }
      return;
    }

    this.handleTubeTap(hitTube);
  }

  public onPointerCancel(pointerId: number): void {
    if (pointerId === this.activePointerId) {
      this.activePointerId = null;
      this.pointerDownTube = null;
    }
  }

  public hitTestTube(x: number, y: number): number | null {
    for (const tg of this.layout.tubes) {
      if (x >= tg.hitLeft && x <= tg.hitRight && y >= tg.hitTop && y <= tg.hitBottom) {
        return tg.index;
      }
    }
    return null;
  }

  /**
   * Programmatic tap entry (also used by keyboard / automated tests)
   */
  public handleTubeTap(tubeIdx: number): void {
    if (this.isPaused || this.isLevelFinished || this.globalInputLocked) return;
    if (tubeIdx < 0 || tubeIdx >= this.board.getTubeCount()) return;

    // Node 8: Shuffle Selection Mode
    if (this.shuffleSelectionMode) {
      this.executeShuffleOnTube(tubeIdx);
      return;
    }

    // If this tube is currently involved in a flight reservation, gently ignore or queue safety
    if ((this.reservedTargetTubes.get(tubeIdx) ?? 0) > 0 && this.selectedTube === null) {
      // Wait for incoming ball to land before pulling back out of same target tube
      return;
    }

    // Case A: No tube currently selected -> Try Node 1 (Select Source) or Node 2 (Invalid/Locked Tap)
    if (this.selectedTube === null) {
      if (this.board.canSelectSource(tubeIdx)) {
        this.selectedTube = tubeIdx;
        this.selectAnimProgress = 0;
        this.audio.playSfx('pipe_clk', { volume: 0.78 });
        this.haptics.trigger('SelectTube');
        this.callbacks.onHudUpdate();
      } else {
        this.triggerInvalidTubeTap(tubeIdx);
      }
      return;
    }

    // Case B: Tapped same selected tube -> Cancel selection (100ms drop back)
    if (this.selectedTube === tubeIdx) {
      this.cancelSelection();
      return;
    }

    const from = this.selectedTube;
    const to = tubeIdx;

    // Case C: Valid Target Drop -> Execute In-Flight Reservation Move!
    if (this.board.canImport(from, to) && (this.reservedSourceTubes.get(to) ?? 0) === 0) {
      this.executeMove(from, to);
      return;
    }

    // Case D: Node 7 — Seamless Switch Selection OR Invalid Drop bounce
    if (this.board.canSelectSource(to)) {
      // Parallel cancel old + lift new (zero stall!)
      this.startCancelDropAnim(from);
      this.selectedTube = to;
      this.selectAnimProgress = 0;
      this.audio.playSfx('pipe_clk', { volume: 0.78 });
      this.haptics.trigger('SelectTube');
      this.callbacks.onHudUpdate();
    } else {
      // Unselectable target -> drop old ball cleanly + bump feedback
      this.cancelSelection();
      this.triggerInvalidTubeTap(to);
      this.noMove.recordDeadlockBlindTap();
    }
  }

  private cancelSelection(): void {
    if (this.selectedTube === null) return;
    this.startCancelDropAnim(this.selectedTube);
    this.selectedTube = null;
    this.selectAnimProgress = 0;
    this.audio.playSfx('ball', { volume: 0.45, pitch: 0.92 });
    this.callbacks.onHudUpdate();
  }

  private startCancelDropAnim(tubeIdx: number): void {
    const t = this.board.getTube(tubeIdx);
    if (!t || t.balls.length === 0) return;
    const slow = this.getSave().settings.slowMode;
    this.cancelDropAnim = {
      tubeIndex: tubeIdx,
      ball: t.balls[t.balls.length - 1],
      slotIndex: t.balls.length - 1,
      elapsedMs: 0,
      durationMs: slow ? TIMING.SELECT_LIFT_SLOW_MS : TIMING.CANCEL_DROP_MS,
    };
  }

  private triggerInvalidTubeTap(tubeIdx: number): void {
    const t = this.board.getTube(tubeIdx);
    const anim = this.tubeAnims[tubeIdx];
    if (anim) {
      anim.shakeElapsedMs = 0;
      anim.shakeDurationMs = TIMING.INVALID_SHAKE_MS;
    }
    this.audio.playSfx('invalid_bump', { volume: 0.8 });
    this.haptics.trigger('InvalidLock');

    if (t.isCurtainClosed) {
      this.callbacks.onToast('Complete any tube to lift the curtain!');
    } else if (t.vineLocks > 0) {
      this.callbacks.onToast('Complete a tube to break the vine lock!');
    } else if (t.limitOutRemaining !== null && t.limitOutRemaining <= 0) {
      this.callbacks.onToast('Exit limit reached on this tube!');
    } else if (this.board.isTopFrozen(tubeIdx)) {
      this.callbacks.onToast('Frozen! Make moves on other tubes to thaw.');
    }
    this.noMove.recordDeadlockBlindTap();
  }

  // ==================== CORE MOVE & IN-FLIGHT RESERVATION ====================

  public executeMove(from: number, to: number): boolean {
    if (!this.board.canSelectSource(from) || !this.board.canImport(from, to)) {
      return false;
    }

    const src = this.board.getTube(from);
    const dst = this.board.getTube(to);
    const run = this.board.countTopSameMovable(from);
    const moveCount = Math.min(run, this.board.getRemain(to));
    if (moveCount <= 0) return false;

    const colorId = src.balls[src.balls.length - 1].colorId;
    const hadMagnet = src.balls
      .slice(src.balls.length - moveCount)
      .some((b) => b.isMagnet);

    // Clear selection & deadlock hints immediately (non-blocking!)
    this.selectedTube = null;
    this.selectAnimProgress = 0;
    this.noMove.clear();
    this.startedSteps++;

    // Reserve source & target in-flight immediately so logical state stays 100% consistent
    this.reservedSourceTubes.set(from, (this.reservedSourceTubes.get(from) ?? 0) + moveCount);
    this.reservedTargetTubes.set(to, (this.reservedTargetTubes.get(to) ?? 0) + moveCount);

    const startLenSrc = src.balls.length;
    const startLenDst = dst.balls.length;
    const movedBalls = src.balls.splice(src.balls.length - moveCount, moveCount);
    // Transfer from top of source down to target (topmost goes first)
    const transferOrder: BallInstance[] = [];
    for (let i = movedBalls.length - 1; i >= 0; i--) {
      dst.balls.push(movedBalls[i]);
      transferOrder.push(movedBalls[i]);
    }

    // Track atomic undo metadata
    const revealedQuestionBallIds: string[] = [];
    const newSrcTop = this.board.getTopBall(from);
    if (newSrcTop && newSrcTop.isHidden) {
      newSrcTop.isHidden = false;
      revealedQuestionBallIds.push(newSrcTop.id);
      this.questionFlips.set(newSrcTop.id, {
        ballId: newSrcTop.id,
        elapsedMs: 0,
        durationMs: TIMING.QUESTION_FLIP_MS,
        revealing: true,
      });
      this.audio.playSfx('pipe_clk', { volume: 0.72, pitch: 1.15 });
      const tg = this.layout.tubes[from];
      if (tg) {
        this.vfx.spawnSparkles(tg.x, getBallSlotY(tg, src.balls.length - 1), '#FFFFFF', 6, 'star');
      }
    }

    // LimitOut decrement
    let limitOutTubeId: number | undefined;
    if (src.limitOutRemaining !== null && src.limitOutRemaining > 0) {
      src.limitOutRemaining--;
      limitOutTubeId = from;
      this.audio.playSfx('limit_vine_break', { volume: 0.85 });
      const tg = this.layout.tubes[from];
      if (tg) this.vfx.spawnSparkles(tg.x, tg.topY + 12, '#4CC964', 8, 'leaf');
    }

    // Frozen balls thaw 1 layer across other tubes
    const thawedFrozenDeltas: Array<{ ballId: string; prevIce: number }> = [];
    for (let i = 0; i < this.board.getTubeCount(); i++) {
      if (i === to) continue;
      const top = this.board.getTopBall(i);
      if (top && top.iceLayers > 0) {
        thawedFrozenDeltas.push({ ballId: top.id, prevIce: top.iceLayers });
        top.iceLayers--;
        this.audio.playSfx('ice_crack', { volume: 0.82 });
        const tg = this.layout.tubes[i];
        if (tg) {
          this.vfx.spawnSparkles(
            tg.x,
            getBallSlotY(tg, this.board.getCount(i) - 1),
            '#AEE8FF',
            12,
            'ice'
          );
        }
      }
    }

    // Check Magnet Pull if a magnet ball landed and matching unlocked balls exist elsewhere
    const magnetSnapshot: Array<{ ballId: string; fromTube: number; fromSlot: number }> = [];
    const magnetBallsToAnimate: Array<{ ball: BallInstance; fromTube: number; fromSlot: number; toSlot: number }> = [];
    if (hadMagnet && this.board.getRemain(to) > 0) {
      for (let i = 0; i < this.board.getTubeCount() && this.board.getRemain(to) > 0; i++) {
        if (i === to) continue;
        const t = this.board.getTube(i);
        if (t.isCurtainClosed || t.vineLocks > 0 || t.isCompleted) continue;
        for (let s = t.balls.length - 1; s >= 0 && this.board.getRemain(to) > 0; s--) {
          const b = t.balls[s];
          if (b.colorId === colorId && b.iceLayers === 0) {
            b.isHidden = false;
            t.balls.splice(s, 1);
            const targetSlot = dst.balls.length;
            dst.balls.push(b);
            magnetSnapshot.push({ ballId: b.id, fromTube: i, fromSlot: s });
            magnetBallsToAnimate.push({ ball: b, fromTube: i, fromSlot: s, toSlot: targetSlot });
            // Reveal newly exposed top on pulled tube if any
            const exposed = this.board.getTopBall(i);
            if (exposed && exposed.isHidden) {
              exposed.isHidden = false;
              revealedQuestionBallIds.push(exposed.id);
            }
          }
        }
      }
      // Consume magnet flag on balls in target
      for (const b of dst.balls) {
        if (b.isMagnet) b.isMagnet = false;
      }
    }

    // Check tube completion, curtain/vine unlocks
    const unlockedVineTubeIds: number[] = [];
    const unlockedCurtainTubeIds: number[] = [];
    const completedNow = this.board.isTubeCompletedPure(to);
    if (completedNow) {
      dst.isCompleted = true;
      const curtainTube = this.board.tubes.find((t) => t.isCurtainClosed);
      if (curtainTube) {
        curtainTube.isCurtainClosed = false;
        unlockedCurtainTubeIds.push(curtainTube.index);
        const ca = this.tubeAnims[curtainTube.index];
        if (ca) {
          ca.curtainAnimating = true;
          ca.curtainOpenElapsedMs = 0;
        }
        this.audio.playSfx('curtain_open', { volume: 0.88 });
      }
      const vineTube = this.board.tubes.find((t) => t.vineLocks > 0);
      if (vineTube) {
        vineTube.vineLocks--;
        unlockedVineTubeIds.push(vineTube.index);
        const va = this.tubeAnims[vineTube.index];
        if (va) {
          va.vineAnimating = true;
          va.vineBreakElapsedMs = 0;
        }
        this.audio.playSfx('vine', { volume: 0.88 });
        const vtg = this.layout.tubes[vineTube.index];
        if (vtg) this.vfx.spawnSparkles(vtg.x, vtg.y, '#4CC964', 12, 'leaf');
      }
    }

    // Record atomic step in Undo stack
    const step: RecordStep = {
      kind: magnetSnapshot.length > 0 ? 'magnet' : 'move',
      fromTube: from,
      toTube: to,
      count: moveCount,
      colorId,
      revealedQuestionBallIds,
      thawedFrozenDeltas,
      unlockedVineTubeIds,
      unlockedCurtainTubeIds,
      limitOutTubeId,
      wasTargetCompletedAfter: completedNow,
      magnetSnapshot: magnetSnapshot.length > 0 ? magnetSnapshot : undefined,
    };
    this.undoStack.push(step);

    // Spawn staggered multi-ball parabola animations (45ms stagger, 120ms arc, 100ms drop, 80ms bounce)
    const fromGeom = this.layout.tubes[from];
    const toGeom = this.layout.tubes[to];
    const slowMult = this.getSave().settings.slowMode ? 1.5 : 1.0;
    const isWaterSkin = this.getSave().selectedBallSkin === 'BALL_WATER';

    this.audio.playSfx('pipe_clk', { volume: 0.72 });

    if (magnetBallsToAnimate.length > 0) {
      // P1 Input Gate during magnet portal teleportation
      this.globalInputLocked = true;
    }

    transferOrder.forEach((ball, idx) => {
      const fromSlot = startLenSrc - 1 - idx;
      const toSlot = startLenDst + idx;
      const isLastMainBall = idx === transferOrder.length - 1;

      this.inFlightAnims.push({
        ball,
        fromTube: from,
        toTube: to,
        fromSlot,
        toSlot,
        startX: fromGeom.x,
        startY: idx === 0 ? fromGeom.liftY : getBallSlotY(fromGeom, fromSlot),
        fromTopY: fromGeom.liftY,
        toTopY: toGeom.liftY,
        endX: toGeom.x,
        endY: getBallSlotY(toGeom, toSlot),
        delayMs: idx * TIMING.MULTI_BALL_STAGGER_MS,
        elapsedMs: 0,
        liftMs: idx === 0 ? 0 : Math.round(80 * slowMult),
        arcMs: Math.round(TIMING.ARC_MOVE_MS * slowMult),
        dropMs: Math.round(TIMING.DROP_IN_TUBE_MS * slowMult),
        bounceMs: TIMING.LAND_BOUNCE_MS,
        landedNotified: false,
        isUndo: false,
        isMagnet: false,
        onLand: () => {
          if (isWaterSkin) {
            this.audio.playSfx('water_splash', { volume: 0.85 });
            this.vfx.spawnSparkles(toGeom.x, getBallSlotY(toGeom, toSlot), '#80EAFF', 7, 'water');
          } else {
            this.audio.playBallLand(0.95);
          }
          if (isLastMainBall && magnetBallsToAnimate.length === 0) {
            this.onMoveLandingFinished(to, completedNow, colorId);
          }
        },
        onComplete: () => {
          this.releaseReservation(from, to);
        },
      });
    });

    // Queue magnet teleport animations right after main ball lands
    if (magnetBallsToAnimate.length > 0) {
      const baseDelay = (transferOrder.length - 1) * TIMING.MULTI_BALL_STAGGER_MS + 200;
      magnetBallsToAnimate.forEach((m, idx) => {
        const mgFrom = this.layout.tubes[m.fromTube];
        const isLast = idx === magnetBallsToAnimate.length - 1;
        this.inFlightAnims.push({
          ball: m.ball,
          fromTube: m.fromTube,
          toTube: to,
          fromSlot: m.fromSlot,
          toSlot: m.toSlot,
          startX: mgFrom.x,
          startY: getBallSlotY(mgFrom, m.fromSlot),
          fromTopY: mgFrom.liftY,
          toTopY: toGeom.liftY,
          endX: toGeom.x,
          endY: getBallSlotY(toGeom, m.toSlot),
          delayMs: baseDelay + idx * TIMING.MAGNET_STAGGER_MS,
          elapsedMs: 0,
          liftMs: 60,
          arcMs: TIMING.MAGNET_TRANSFER_MS - 120,
          dropMs: 60,
          bounceMs: TIMING.LAND_BOUNCE_MS,
          landedNotified: false,
          isUndo: false,
          isMagnet: true,
          onLand: () => {
            this.audio.playBallLand(0.95);
            this.vfx.spawnSparkles(toGeom.x, toGeom.topY, '#F9CA09', 8, 'star');
            if (isLast) {
              this.globalInputLocked = false;
              this.onMoveLandingFinished(to, completedNow, colorId);
            }
          },
        });
      });
    }

    this.persistActiveSnapshot();
    this.callbacks.onHudUpdate();
    return true;
  }

  private releaseReservation(from: number, to: number): void {
    const sf = (this.reservedSourceTubes.get(from) ?? 1) - 1;
    if (sf <= 0) this.reservedSourceTubes.delete(from);
    else this.reservedSourceTubes.set(from, sf);

    const st = (this.reservedTargetTubes.get(to) ?? 1) - 1;
    if (st <= 0) this.reservedTargetTubes.delete(to);
    else this.reservedTargetTubes.set(to, st);
  }

  private onMoveLandingFinished(targetTube: number, completedNow: boolean, colorId: number): void {
    if (completedNow) {
      this.triggerTubeCompletionShow(targetTube, colorId);
    }

    // Check full board victory!
    if (this.board.isSolved() && !this.isLevelFinished) {
      this.isLevelFinished = true;
      this.globalInputLocked = true;
      this.noMove.clear();

      // Clear active level snapshot upon winning
      const save = this.getSave();
      save.activeLevel = null;
      this.callbacks.onSaveRequested();

      // Exact 1400ms pure-board appreciation window before Victory Celebration (vfx_spec 1.2 & 6)
      this.settlementTimerId = window.setTimeout(() => {
        this.settlementTimerId = null;
        this.vfx.spawnVictoryFireworks(this.layout.viewportWidth, this.layout.viewportHeight);
        this.vfx.triggerCameraMicroShake(3, TIMING.CAMERA_WIN_SHAKE_MS);
        this.haptics.trigger('LevelWin');
        this.audio.playSfx('success', { volume: 0.98 });

        const cfg = this.levelConfig!;
        this.callbacks.onLevelComplete({
          levelId: cfg.levelId,
          mode: cfg.mode,
          dailyDateKey: cfg.dailyDateKey,
          levelSessionId: this.levelSessionId,
          moves: this.startedSteps,
          elapsedMs: this.elapsedMs,
          starsEarned: Math.max(3, this.feedback.getTotalStars()),
          coinsEarned: cfg.isHard ? 45 : 25,
          isHard: cfg.isHard,
        });
      }, TIMING.SETTLEMENT_DELAY_MS);
      return;
    }

    // Evaluate Deadlock when all in-flight animations settle
    if (!completedNow && this.inFlightAnims.filter((a) => !a.landedNotified).length === 0) {
      this.evaluateDeadlock();
    }
  }

  private triggerTubeCompletionShow(tubeIdx: number, colorId: number): void {
    const save = this.getSave();
    const effectId = save.selectedFullEffect;
    const anim = this.tubeAnims[tubeIdx];
    const tg = this.layout.tubes[tubeIdx];
    const colorSpec = BALL_COLOR_MAP.get(colorId);
    const tintHex = colorSpec?.hex ?? '#F9CA09';

    if (anim) {
      anim.fullPulseElapsedMs = TIMING.FULL_PIPE_PULSE_MS;
      if (effectId === FullTubeEffectId.Stopper) {
        anim.corkAnimState = 'appearing';
        anim.corkElapsedMs = 0;
      } else if (effectId === FullTubeEffectId.Candle) {
        anim.corkAnimState = 'sealed';
        anim.candleElapsedMs = 0;
      } else {
        anim.corkAnimState = 'sealed';
      }
    }

    this.audio.playSfx('pipe_success', { volume: 0.95 });
    const delayMs = this.haptics.scheduleTubeComplete(effectId); // 200ms none, 360ms stopper/candle

    // Evaluate 5-tier consecutive combo praise
    const praise = this.feedback.onTubeCompleted(
      this.startedSteps,
      this.board.getTube(tubeIdx).isInitialCompleted
    );

    // Strictly align confetti burst, micro-shake, praise banner, voiceover & flying stars at contact frame (+360ms / +200ms)!
    const fxTimer = window.setTimeout(() => {
      if (tg) {
        this.vfx.spawnTubeCompleteBurst(tg.x, tg.topY, tintHex, effectId === FullTubeEffectId.None ? 18 : 24);
        this.vfx.spawnFlyStars(
          tg.x,
          tg.topY,
          this.hudStarTargetX,
          this.hudStarTargetY,
          this.layout.viewportWidth,
          3,
          () => this.callbacks.onHudStarArrive()
        );
      }
      this.vfx.triggerCameraMicroShake(2, TIMING.CAMERA_MICRO_SHAKE_MS);

      if (praise.triggered) {
        this.vfx.showPraise(praise.text, praise.color, praise.glow);
        // Voiceover starts +40ms after visual burst (vfx_spec 1.2: 580ms visual -> 620ms voice)
        const voTimer = window.setTimeout(() => {
          this.audio.playVoiceover(praise.audioKey as VoiceKey);
        }, 40);
        this.scheduledFxTimers.push(voTimer);
      }

      // Fortune Cookie collection check
      if (
        this.levelConfig &&
        !this.cookieCollected &&
        this.levelConfig.cookieColorId === colorId
      ) {
        this.cookieCollected = true;
        this.audio.playSfx('collect_coin', { volume: 0.9 });
        this.callbacks.onFortuneCookieTriggered(colorId);
      }

      this.callbacks.onHudUpdate();
    }, delayMs);

    this.scheduledFxTimers.push(fxTimer);
  }

  public evaluateDeadlock(): void {
    if (this.isLevelFinished) return;
    const canAddTube = this.canAddMoreTube();
    const canShuffle = getEligibleShuffleTubes(this.board).length > 0;
    const canUndo = this.undoStack.length > 0;
    this.noMove.evaluate(this.board, { canAddTube, canShuffle, canUndo });
  }

  // ==================== UNDO / ADD TUBE / SHUFFLE PROPS ====================

  public canUndo(): boolean {
    return !this.globalInputLocked && !this.isLevelFinished && this.undoStack.length > 0;
  }

  public needsAdForUndo(): boolean {
    return this.undoRemaining <= 0 && this.undoStack.length > 0;
  }

  public refillUndoFromAd(): void {
    this.undoRemaining = GAMEPLAY_LIMITS.FREE_UNDOS_PER_LEVEL;
    this.persistActiveSnapshot();
    this.callbacks.onHudUpdate();
  }

  /**
   * Atomic Undo (dev_spec 2.3 & 4.1):
   * Reverses move/shuffle/magnet, re-hides revealed '?' balls, restores ice, vine, curtain,
   * limitOut count, un-seals cork (133ms pop-off), and NEVER refunds spent undo quota.
   */
  public executeUndo(): boolean {
    if (!this.canUndo() || this.undoRemaining <= 0) return false;
    // Wait for any active flight to finish cleanly before rolling back
    if (this.inFlightAnims.length > 0) {
      this.inFlightAnims = [];
      this.reservedSourceTubes.clear();
      this.reservedTargetTubes.clear();
    }

    const step = this.undoStack.pop()!;
    this.undoRemaining = Math.max(0, this.undoRemaining - 1);
    this.selectedTube = null;
    this.selectAnimProgress = 0;
    this.noMove.clear();

    this.audio.playSfx('undo', { volume: 0.9 });

    // Restore Shuffle snapshot
    if (step.kind === 'shuffle' && step.shuffleSnapshot) {
      const tube = this.board.getTube(step.shuffleSnapshot.tubeIndex);
      let k = 0;
      for (let i = 0; i < tube.balls.length; i++) {
        if (tube.balls[i].iceLayers === 0 && k < step.shuffleSnapshot.prevUnfrozenOrder.length) {
          tube.balls[i] = { ...step.shuffleSnapshot.prevUnfrozenOrder[k++] };
        }
      }
      this.persistActiveSnapshot();
      this.callbacks.onHudUpdate();
      return true;
    }

    const src = this.board.getTube(step.fromTube);
    const dst = this.board.getTube(step.toTube);

    // If target was completed on this step, pop off cork (133ms anim) & unseal
    if (step.wasTargetCompletedAfter) {
      dst.isCompleted = false;
      this.feedback.onTubeUncompleted();
      const ta = this.tubeAnims[step.toTube];
      if (ta) {
        ta.corkAnimState = 'disappearing';
        ta.corkElapsedMs = 0;
      }
    }

    // Roll back vine & curtain unlocks
    for (const vid of step.unlockedVineTubeIds) {
      this.board.getTube(vid).vineLocks++;
    }
    for (const cid of step.unlockedCurtainTubeIds) {
      this.board.getTube(cid).isCurtainClosed = true;
    }

    // Roll back magnet pulled balls first
    if (step.magnetSnapshot && step.magnetSnapshot.length > 0) {
      for (let i = step.magnetSnapshot.length - 1; i >= 0; i--) {
        const m = step.magnetSnapshot[i];
        const idx = dst.balls.findIndex((b) => b.id === m.ballId);
        if (idx >= 0) {
          const [pulled] = dst.balls.splice(idx, 1);
          const origTube = this.board.getTube(m.fromTube);
          origTube.balls.splice(Math.min(m.fromSlot, origTube.balls.length), 0, pulled);
        }
      }
    }

    // Move balls back from dst -> src with fast 75% reverse parabola (240ms)
    const dstStartLen = dst.balls.length;
    const srcStartLen = src.balls.length;
    const returned = dst.balls.splice(dst.balls.length - step.count, step.count);
    const reverseOrder: BallInstance[] = [];
    for (let i = returned.length - 1; i >= 0; i--) {
      src.balls.push(returned[i]);
      reverseOrder.push(returned[i]);
    }

    if (step.kind === 'magnet' && src.balls.length > 0) {
      src.balls[src.balls.length - 1].isMagnet = true;
    }

    // Re-hide revealed question balls strictly per RecordStep (dev_spec 2.3 & design_spec 5.3)
    for (const qid of step.revealedQuestionBallIds) {
      for (const t of this.board.tubes) {
        const found = t.balls.find((b) => b.id === qid);
        if (found) {
          found.isHidden = true;
          this.questionFlips.set(found.id, {
            ballId: found.id,
            elapsedMs: 0,
            durationMs: TIMING.QUESTION_FLIP_MS,
            revealing: false,
          });
        }
      }
    }

    // Restore thawed frozen ice layers
    for (const delta of step.thawedFrozenDeltas) {
      for (const t of this.board.tubes) {
        const found = t.balls.find((b) => b.id === delta.ballId);
        if (found) found.iceLayers = delta.prevIce;
      }
    }

    // Restore LimitOut count
    if (step.limitOutTubeId !== undefined) {
      const lt = this.board.getTube(step.limitOutTubeId);
      if (lt.limitOutRemaining !== null) lt.limitOutRemaining++;
    }

    // Reverse parabola visual animation (75ms lift + 90ms arc + 75ms drop = 240ms, 30ms stagger)
    const fromGeom = this.layout.tubes[step.toTube];
    const toGeom = this.layout.tubes[step.fromTube];
    reverseOrder.forEach((ball, idx) => {
      const fromSlot = dstStartLen - 1 - idx;
      const toSlot = srcStartLen + idx;
      this.inFlightAnims.push({
        ball,
        fromTube: step.toTube,
        toTube: step.fromTube,
        fromSlot,
        toSlot,
        startX: fromGeom.x,
        startY: getBallSlotY(fromGeom, fromSlot),
        fromTopY: fromGeom.liftY,
        toTopY: toGeom.liftY,
        endX: toGeom.x,
        endY: getBallSlotY(toGeom, toSlot),
        delayMs: idx * TIMING.UNDO_STAGGER_MS,
        elapsedMs: 0,
        liftMs: TIMING.UNDO_LIFT_MS,
        arcMs: TIMING.UNDO_ARC_MS,
        dropMs: TIMING.UNDO_DROP_MS,
        bounceMs: 50,
        landedNotified: false,
        isUndo: true,
        isMagnet: false,
      });
    });

    this.persistActiveSnapshot();
    this.callbacks.onHudUpdate();
    return true;
  }

  public canAddMoreTube(): boolean {
    return (
      !this.isLevelFinished &&
      this.extraTubesAdded < GAMEPLAY_LIMITS.MAX_EXTRA_TUBES_PER_LEVEL &&
      this.board.getTubeCount() < 15
    );
  }

  public executeAddTube(consumeStock = true): boolean {
    if (!this.canAddMoreTube()) {
      this.callbacks.onToast('Extra tube limit reached for this level!');
      return false;
    }
    const save = this.getSave();
    if (consumeStock) {
      if (save.addTubeStock <= 0) return false;
      save.addTubeStock--;
    }

    this.selectedTube = null;
    this.selectAnimProgress = 0;
    this.noMove.clear();
    this.extraTubesAdded++;

    const cap = this.levelConfig?.capacity ?? 4;
    const newIndex = this.board.getTubeCount();
    this.board.tubes.push({
      index: newIndex,
      capacity: cap,
      balls: [],
      isCurtainClosed: false,
      vineLocks: 0,
      limitOutRemaining: null,
      isInitialCompleted: false,
      isCompleted: false,
      isTempExtra: true,
    });

    const anim = this.createTubeAnim(false);
    anim.addBounceActive = true;
    anim.addBounceElapsedMs = 0;
    this.tubeAnims.push(anim);

    this.globalInputLocked = true;
    const t = window.setTimeout(() => {
      this.globalInputLocked = false;
    }, TIMING.ADD_TUBE_TOTAL_MS);
    this.scheduledFxTimers.push(t);

    this.audio.playSfx('add_pipe', { volume: 0.92 });
    this.recomputeLayout(this.layout.viewportWidth, this.layout.viewportHeight);
    this.persistActiveSnapshot();
    this.callbacks.onHudUpdate();
    return true;
  }

  public getEligibleShuffleTubes(): number[] {
    return getEligibleShuffleTubes(this.board);
  }

  public enterShuffleSelection(): boolean {
    if (this.globalInputLocked || this.isLevelFinished) return false;
    const eligible = this.getEligibleShuffleTubes();
    if (eligible.length === 0) {
      // Strictly never deduct stock or launch ad when no eligible tubes exist (dev_spec 4.1)
      this.callbacks.onToast('No tubes can be shuffled right now.');
      return false;
    }
    this.selectedTube = null;
    this.selectAnimProgress = 0;
    this.shuffleSelectionMode = true;
    this.callbacks.onHudUpdate();
    return true;
  }

  public cancelShuffleSelection(): void {
    this.shuffleSelectionMode = false;
    this.callbacks.onHudUpdate();
  }

  public executeShuffleOnTube(tubeIdx: number, consumeStock = true): boolean {
    const plan = tryPlanShuffle(this.board, tubeIdx);
    if (!plan) {
      this.callbacks.onToast('Select a highlighted multi-color tube to shuffle.');
      return false;
    }

    const save = this.getSave();
    if (consumeStock) {
      if (save.shuffleStock <= 0) {
        this.shuffleSelectionMode = false;
        this.callbacks.onHudUpdate();
        return false;
      }
      save.shuffleStock--;
    }

    this.shuffleSelectionMode = false;
    this.noMove.clear();
    this.globalInputLocked = true;

    const anim = this.tubeAnims[tubeIdx];
    if (anim) {
      anim.shuffleActive = true;
      anim.shuffleElapsedMs = 0;
    }

    // Apply plan logically & push atomic Shuffle undo step
    this.board.getTube(tubeIdx).balls = plan.nextBalls;
    this.undoStack.push({
      kind: 'shuffle',
      fromTube: tubeIdx,
      toTube: tubeIdx,
      count: plan.prevUnfrozenOrder.length,
      colorId: 0,
      revealedQuestionBallIds: [],
      thawedFrozenDeltas: [],
      unlockedVineTubeIds: [],
      unlockedCurtainTubeIds: [],
      wasTargetCompletedAfter: false,
      shuffleSnapshot: {
        tubeIndex: tubeIdx,
        prevUnfrozenOrder: plan.prevUnfrozenOrder,
      },
    });

    const unlockTimer = window.setTimeout(() => {
      if (anim) anim.shuffleActive = false;
      this.globalInputLocked = false;
      this.audio.playBallLand(0.9);
      this.haptics.trigger('SelectTube');
      this.callbacks.onHudUpdate();
    }, TIMING.SHUFFLE_MS);
    this.scheduledFxTimers.push(unlockTimer);

    this.persistActiveSnapshot();
    this.callbacks.onHudUpdate();
    return true;
  }

  // ==================== FRAME UPDATE & PERSISTENCE ====================

  public update(dtMs: number): void {
    if (!this.isPaused && !this.isLevelFinished) {
      this.elapsedMs += dtMs;
    }

    if (this.spawnAnimActive) {
      this.spawnAnimElapsedMs += dtMs;
      if (this.spawnAnimElapsedMs >= 520) {
        this.spawnAnimActive = false;
      }
    }

    // Selected ball lift progress (100ms or 200ms slow mode)
    if (this.selectedTube !== null && this.selectAnimProgress < 1) {
      const liftDur = this.getSave().settings.slowMode
        ? TIMING.SELECT_LIFT_SLOW_MS
        : TIMING.SELECT_LIFT_MS;
      this.selectAnimProgress = Math.min(1, this.selectAnimProgress + dtMs / liftDur);
    }

    // Cancel drop anim
    if (this.cancelDropAnim) {
      this.cancelDropAnim.elapsedMs += dtMs;
      if (this.cancelDropAnim.elapsedMs >= this.cancelDropAnim.durationMs) {
        this.cancelDropAnim = null;
      }
    }

    // Active parabola ball flights
    for (let i = this.inFlightAnims.length - 1; i >= 0; i--) {
      const f = this.inFlightAnims[i];
      if (f.delayMs > 0) {
        f.delayMs -= dtMs;
        continue;
      }
      f.elapsedMs += dtMs;
      const landTime = f.liftMs + f.arcMs + f.dropMs;
      if (!f.landedNotified && f.elapsedMs >= landTime) {
        f.landedNotified = true;
        f.onLand?.();
      }
      if (f.elapsedMs >= landTime + f.bounceMs) {
        f.onComplete?.();
        this.inFlightAnims.splice(i, 1);
      }
    }

    // Per-tube animations
    for (let i = 0; i < this.tubeAnims.length; i++) {
      const ta = this.tubeAnims[i];
      if (ta.shakeDurationMs > 0) {
        ta.shakeElapsedMs += dtMs;
        if (ta.shakeElapsedMs >= ta.shakeDurationMs) {
          ta.shakeDurationMs = 0;
          ta.shakeElapsedMs = 0;
        }
      }
      if (ta.fullPulseElapsedMs > 0) {
        ta.fullPulseElapsedMs = Math.max(0, ta.fullPulseElapsedMs - dtMs);
      }
      if (ta.corkAnimState === 'appearing') {
        ta.corkElapsedMs += dtMs;
        ta.corkProgress = Math.min(1, ta.corkElapsedMs / TIMING.CORK_APPEAR_MS);
        if (ta.corkProgress >= 1) ta.corkAnimState = 'sealed';
      } else if (ta.corkAnimState === 'disappearing') {
        ta.corkElapsedMs += dtMs;
        ta.corkProgress = Math.max(0, 1 - ta.corkElapsedMs / TIMING.CORK_DISAPPEAR_MS);
        if (ta.corkProgress <= 0) ta.corkAnimState = 'none';
      }
      if (ta.corkAnimState === 'sealed') {
        ta.candleElapsedMs += dtMs;
      }
      if (ta.shuffleActive) {
        ta.shuffleElapsedMs += dtMs;
      }
      if (ta.curtainAnimating) {
        ta.curtainOpenElapsedMs += dtMs;
        if (ta.curtainOpenElapsedMs >= TIMING.CURTAIN_DISAPPEAR_MS) {
          ta.curtainAnimating = false;
        }
      }
      if (ta.vineAnimating) {
        ta.vineBreakElapsedMs += dtMs;
        if (ta.vineBreakElapsedMs >= TIMING.VINE_BREAK_MS) {
          ta.vineAnimating = false;
        }
      }
      if (ta.addBounceActive) {
        ta.addBounceElapsedMs += dtMs;
        if (ta.addBounceElapsedMs >= TIMING.ADD_TUBE_TOTAL_MS) {
          ta.addBounceActive = false;
        }
      }
    }

    // Question ball flip animations
    for (const [id, q] of this.questionFlips.entries()) {
      q.elapsedMs += dtMs;
      if (q.elapsedMs >= q.durationMs) {
        this.questionFlips.delete(id);
      }
    }

    this.vfx.update(dtMs);
  }

  public getFlyingBallIds(): Set<string> {
    const set = new Set<string>();
    for (const f of this.inFlightAnims) {
      set.add(f.ball.id);
    }
    return set;
  }

  public persistActiveSnapshot(): void {
    if (!this.levelConfig || this.isLevelFinished) return;
    const save = this.getSave();
    save.activeLevel = {
      levelId: this.levelConfig.levelId,
      mode: this.levelConfig.mode,
      dailyDateKey: this.levelConfig.dailyDateKey,
      flags: this.levelConfig.flags,
      capacity: this.levelConfig.capacity,
      tubes: this.board.tubes.map((t) => ({
        ...t,
        balls: t.balls.map((b) => ({ ...b })),
      })),
      undoStack: this.undoStack.map((s) => ({ ...s })),
      undoRemaining: this.undoRemaining,
      extraTubesAdded: this.extraTubesAdded,
      startedSteps: this.startedSteps,
      elapsedMs: this.elapsedMs,
      cookieCollected: this.cookieCollected,
      cookieColorId: this.levelConfig.cookieColorId,
      levelSessionId: this.levelSessionId,
    };
    this.callbacks.onSaveRequested();
  }

  public clearTimers(): void {
    if (this.settlementTimerId !== null) {
      clearTimeout(this.settlementTimerId);
      this.settlementTimerId = null;
    }
    for (const id of this.scheduledFxTimers) {
      clearTimeout(id);
    }
    this.scheduledFxTimers = [];
    this.haptics.cancelScheduled();
  }
}
