import { describe, expect, it } from 'vitest';
import { BoardState } from '../src/core/boardState';
import { ShuffleRules } from '../src/core/shuffleRules';
import { Rng } from '../src/core/rng';

describe('ShuffleRules.isTubeEligible', () => {
  it('rejects empty, sealed, single-color, curtain, vine and all-frozen tubes', () => {
    const st = BoardState.fromColors([[], [1, 1, 1, 1], [2, 2], [1, 2], [1, 2], [1, 2], [3, 4]], 4);
    st.tubes[4].curtain = true;
    st.tubes[5].vine = true;
    st.tubes[6].balls.forEach((b) => (b.ice = 1));
    expect([0, 1, 2, 3, 4, 5, 6].map((i) => ShuffleRules.isTubeEligible(st, i))).toEqual([false, false, false, true, false, false, false]);
  });

  it('counts only unfrozen balls toward the 2-color requirement', () => {
    const st = BoardState.fromColors([[1, 2, 2]], 4);
    st.tubes[0].balls[0].ice = 2;
    expect(ShuffleRules.isTubeEligible(st, 0)).toBe(false);
  });

  it('hasAnyEligible is false on boards with nothing to shuffle (no charge path)', () => {
    expect(ShuffleRules.hasAnyEligible(BoardState.fromColors([[1, 1, 1, 1], [], [2, 2]]))).toBe(false);
  });
});

describe('ShuffleRules.tryPlanShuffle', () => {
  it('produces a different order whose new top can be exported immediately', () => {
    const st = BoardState.fromColors([[1, 2, 3, 2], [3], [4, 4, 4, 4]], 4);
    const order = ShuffleRules.tryPlanShuffle(st, 0, new Rng(7))!;
    expect(order).not.toBeNull();
    expect(order.map((b) => b.color).join()).not.toBe('1,2,3,2');
    const top = order[order.length - 1].color;
    expect(ShuffleRules.canTopExport(st, 0, top)).toBe(true);
    expect(top).toBe(3); // only color 3 can be received by T1
  });

  it('keeps frozen balls in their original slots', () => {
    const st = BoardState.fromColors([[1, 2, 3, 4], []], 4);
    st.tubes[0].balls[1].ice = 1;
    const frozenId = st.tubes[0].balls[1].id;
    for (let s = 1; s < 20; s++) {
      const order = ShuffleRules.tryPlanShuffle(st, 0, new Rng(s))!;
      expect(order[1].id).toBe(frozenId);
    }
  });

  it('is deterministic for the same seed', () => {
    const st = BoardState.fromColors([[1, 2, 3, 4], []], 4);
    const a = ShuffleRules.tryPlanShuffle(st, 0, new Rng(42))!.map((b) => b.id);
    const b = ShuffleRules.tryPlanShuffle(st, 0, new Rng(42))!.map((b) => b.id);
    expect(a).toEqual(b);
  });

  it('falls back to BuildDifferentOrder when nothing is exportable', () => {
    const st = BoardState.fromColors([[1, 2], [3, 3, 3, 3]], 4);
    const order = ShuffleRules.tryPlanShuffle(st, 0, new Rng(1))!;
    expect(order.map((b) => b.color)).toEqual([2, 1]);
  });

  it('returns null for an ineligible tube', () => {
    expect(ShuffleRules.tryPlanShuffle(BoardState.fromColors([[1, 1]]), 0, new Rng(1))).toBeNull();
  });

  it('writes an undoable Shuffle record that restores the exact order', () => {
    const st = BoardState.fromColors([[1, 2, 3, 4], []], 4);
    const before = st.tubes[0].balls.map((b) => b.id);
    const order = ShuffleRules.tryPlanShuffle(st, 0, new Rng(3))!;
    const step = ShuffleRules.applyShuffle(st, 0, order);
    expect(step.kind).toBe('shuffle');
    expect(st.tubes[0].balls.map((b) => b.id)).not.toEqual(before);
    ShuffleRules.undoShuffle(st, step);
    expect(st.tubes[0].balls.map((b) => b.id)).toEqual(before);
  });
});
