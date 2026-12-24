// NoMoveSystem: deadlock detection + Breath / Tip / FullScreen escalation (VFX spec §3.2).
import { TIMING } from '../core/constants';
import type { SolveStatus } from '../core/types';

export type NoMoveStage = 'none' | 'breath' | 'tip' | 'fullscreen';
export type RecommendedItem = 'addTube' | 'shuffle' | 'undo';

export interface NoMoveDecision {
  trigger: boolean;
  delayMs: number;
}

export class NoMoveSystem {
  stage: NoMoveStage = 'none';
  ineffectiveTaps = 0;
  recommended: RecommendedItem = 'addTube';

  /** ZeroLegalMoves fires immediately; exhausted search waits the 1000 ms observation buffer.
   * BudgetExceeded is NEVER reported as a deadlock. */
  static decide(status: SolveStatus): NoMoveDecision {
    if (status === 'ZeroLegalMoves') return { trigger: true, delayMs: 0 };
    if (status === 'ExhaustedUnsolvable') return { trigger: true, delayMs: TIMING.deadlockObserve };
    return { trigger: false, delayMs: 0 };
  }

  static recommend(canAddTube: boolean, canShuffle: boolean, canUndo: boolean): RecommendedItem {
    if (canAddTube) return 'addTube';
    if (canShuffle) return 'shuffle';
    if (canUndo) return 'undo';
    return 'addTube';
  }

  enter(rec: RecommendedItem): void {
    this.recommended = rec;
    this.stage = 'tip'; // breath glow + bubble tip together (non-blocking)
    this.ineffectiveTaps = 0;
  }

  /** a tap that produced no move while deadlocked; 2 of them escalate to the modal */
  onIneffectiveTap(): NoMoveStage {
    if (this.stage === 'none' || this.stage === 'fullscreen') return this.stage;
    this.ineffectiveTaps += 1;
    if (this.ineffectiveTaps >= 2) this.stage = 'fullscreen';
    return this.stage;
  }

  /** any undo / add tube / shuffle / restart clears all hints immediately */
  clear(): void {
    this.stage = 'none';
    this.ineffectiveTaps = 0;
  }
}
