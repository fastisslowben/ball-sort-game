import { BoardState } from '../core/boardState';
import { TIMING } from '../core/constants';
import { BallSortSolver } from '../core/solver';
import { NoMoveStrategy } from '../core/types';

export interface NoMoveSnapshot {
  isDeadlock: boolean;
  reason: 'none' | 'zero_legal_moves' | 'unsolvable';
  strategy: NoMoveStrategy | null;
  recommendedProp: 'addTube' | 'shuffle' | 'undo';
  invalidTapCount: number;
  breathStrong: boolean;
}

/**
 * Deadlock Detection & 3-Strategy Escalation (ball_sort_ingame_vfx_feedback_spec.md 3.2):
 * - ZeroLegalMoves -> triggers Breath/Tip promptly
 * - ExhaustedUnsolvable -> waits 1000ms observation buffer before gentle Breath + Tip
 * - BudgetExceeded -> NEVER false-triggers deadlock
 * - After 2 invalid blind taps in deadlock -> escalates to FullScreen modal
 */
export class NoMoveSystem {
  private solver = new BallSortSolver();
  private timerId: number | null = null;
  private state: NoMoveSnapshot = {
    isDeadlock: false,
    reason: 'none',
    strategy: null,
    recommendedProp: 'addTube',
    invalidTapCount: 0,
    breathStrong: false,
  };
  private onChange?: (snap: NoMoveSnapshot) => void;

  public setListener(fn: (snap: NoMoveSnapshot) => void): void {
    this.onChange = fn;
  }

  public getSnapshot(): NoMoveSnapshot {
    return { ...this.state };
  }

  public clear(): void {
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    const wasActive = this.state.isDeadlock || this.state.strategy !== null;
    this.state = {
      isDeadlock: false,
      reason: 'none',
      strategy: null,
      recommendedProp: 'addTube',
      invalidTapCount: 0,
      breathStrong: false,
    };
    if (wasActive) {
      this.onChange?.(this.getSnapshot());
    }
  }

  public evaluate(
    board: BoardState,
    opts: { canAddTube: boolean; canShuffle: boolean; canUndo: boolean }
  ): void {
    this.clear();
    if (board.isSolved()) return;

    const recommendedProp: 'addTube' | 'shuffle' | 'undo' = opts.canAddTube
      ? 'addTube'
      : opts.canShuffle
      ? 'shuffle'
      : 'undo';

    // Keep evaluation budget crisp (<12ms) on main thread; BudgetExceeded never triggers deadlock
    const res = this.solver.solve(board, { nodeBudget: 12_000, useCache: true });

    if (res.status === 'ZeroLegalMoves') {
      this.state = {
        isDeadlock: true,
        reason: 'zero_legal_moves',
        strategy: 'Tip',
        recommendedProp,
        invalidTapCount: 0,
        breathStrong: true,
      };
      this.onChange?.(this.getSnapshot());
    } else if (res.status === 'ExhaustedUnsolvable') {
      // Gentle 1000ms buffer before non-blocking Breath + Tip hint
      this.timerId = window.setTimeout(() => {
        this.timerId = null;
        this.state = {
          isDeadlock: true,
          reason: 'unsolvable',
          strategy: 'Breath',
          recommendedProp,
          invalidTapCount: 0,
          breathStrong: false,
        };
        this.onChange?.(this.getSnapshot());
      }, TIMING.NO_MOVE_DELAY_MS);
    }
  }

  /**
   * Called when player taps fruitlessly while in deadlock.
   * 1st tap upgrades Breath -> Tip; 2nd tap escalates to FullScreen NoMoveView.
   */
  public recordDeadlockBlindTap(): void {
    if (!this.state.isDeadlock) return;
    this.state.invalidTapCount++;
    if (this.state.invalidTapCount === 1 && this.state.strategy === 'Breath') {
      this.state.strategy = 'Tip';
      this.state.breathStrong = true;
    } else if (this.state.invalidTapCount >= 2) {
      this.state.strategy = 'FullScreen';
    }
    this.onChange?.(this.getSnapshot());
  }

  public forceTriggerForQA(strategy: NoMoveStrategy, recommendedProp: 'addTube' | 'shuffle' | 'undo' = 'addTube'): void {
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    this.state = {
      isDeadlock: true,
      reason: 'zero_legal_moves',
      strategy,
      recommendedProp,
      invalidTapCount: strategy === 'FullScreen' ? 2 : 0,
      breathStrong: strategy !== 'Breath',
    };
    this.onChange?.(this.getSnapshot());
  }
}
