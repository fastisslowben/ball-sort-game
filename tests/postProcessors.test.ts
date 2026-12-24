import { describe, expect, it } from 'vitest';
import { BoardState } from '../src/core/boardState';
import { BallSortSolver } from '../src/core/solver';
import { Rng } from '../src/core/rng';
import { AdditionalModeFlags, GameMode, type LevelData } from '../src/core/types';
import { QUESTION_LAYOUTS, applyMask, isHiddenSlot } from '../src/core/postProcessors/questionProcessor';
import { vineCountForLevel } from '../src/core/postProcessors/vineProcessor';
import { LIMIT_OUT_LAYERS, limitOutProcessor } from '../src/core/postProcessors/limitOutProcessor';
import { cookieTriggered } from '../src/core/postProcessors/cookieProcessor';
import { resolveMagnet, undoMagnet } from '../src/core/postProcessors/magnetProcessor';
import { POST_PROCESSORS } from '../src/core/postProcessors';
import { customLevel } from '../src/core/levelGenerator';

function lvl(cols: number[][], cap = 4): LevelData {
  const st = BoardState.fromColors(cols, cap);
  return { key: 't', mode: GameMode.Normal, level: 20, flags: 0, capacity: cap, colors: 3, empties: 1, seed: 1, tubes: st.tubes };
}

describe('Question (blind ball) processor', () => {
  it('ships 17 QuestionLayout templates whose top entry is always revealed', () => {
    expect(QUESTION_LAYOUTS).toHaveLength(17);
    for (const m of QUESTION_LAYOUTS) expect(m[0]).toBe(0);
  });

  it('dev spec §2.2 index mapping: isHidden = mask[capacity - 1 - slotIndex], top forced visible', () => {
    // mask [0,1,0,1] (top-down) on a full 4-tube: slot3 (top) visible, slot2 hidden, slot1 visible, slot0 hidden
    expect([0, 1, 2, 3].map((s) => isHiddenSlot([0, 1, 0, 1], 4, s, 4))).toEqual([true, false, true, false]);
    expect(isHiddenSlot([1, 1, 1, 1], 4, 3, 4)).toBe(false);
  });

  it('hidden ball reveals when uncovered and is re-hidden by undo (no peeking)', () => {
    const L = lvl([[1, 2, 3], [3], []]);
    applyMask(L, 0, [0, 1, 1, 1]);
    const st = new BoardState(L.tubes);
    expect(st.tubes[0].balls.map((b) => !!b.hidden)).toEqual([true, true, false]);
    const step = st.applyMove(0, 1);
    expect(st.tubes[0].balls[1].hidden).toBeUndefined();
    expect(step.revealedQuestionBallIds).toEqual([st.tubes[0].balls[1].id]);
    st.undoMove(step);
    expect(st.tubes[0].balls[1].hidden).toBe(true);
  });

  it('hidden balls never join a top run', () => {
    const L = lvl([[1, 1, 1], []]);
    applyMask(L, 0, [0, 1, 1, 1]);
    expect(new BoardState(L.tubes).countTopSameMovable(0)).toBe(1);
  });
});

describe('Curtain processor', () => {
  it('curtain tube is not selectable / importable; a completion opens it; undo closes it again', () => {
    const st = BoardState.fromColors([[2, 1, 1, 1], [1], [3, 3]], 4);
    st.tubes[2].curtain = true;
    expect(st.canSelectSource(2)).toBe(false);
    expect(st.canImport(0, 2)).toBe(false);
    const step = st.applyMove(1, 0);
    expect(step.wasTargetCompletedAfter).toBe(false);
    st.undoMove(step);
    const s2 = BoardState.fromColors([[1, 1, 1], [1], [3, 3]], 4);
    s2.tubes[2].curtain = true;
    const st2 = s2.applyMove(1, 0);
    expect(st2.wasTargetCompletedAfter).toBe(true);
    expect(st2.unlockedCurtainTubeIds).toEqual([2]);
    expect(s2.tubes[2].curtain).toBeUndefined();
    s2.undoMove(st2);
    expect(s2.tubes[2].curtain).toBe(true);
  });
});

describe('Frozen processor', () => {
  it('frozen top blocks selection, each move cracks one layer, undo restores counts', () => {
    const st = BoardState.fromColors([[1, 2], [3], [], [4]], 4);
    st.tubes[0].balls[1].ice = 2;
    expect(st.canSelectSource(0)).toBe(false);
    const s1 = st.applyMove(1, 2);
    expect(st.tubes[0].balls[1].ice).toBe(1);
    const s2 = st.applyMove(2, 1);
    expect(st.tubes[0].balls[1].ice).toBeUndefined();
    expect(st.canSelectSource(0)).toBe(true);
    st.undoMove(s2);
    expect(st.tubes[0].balls[1].ice).toBe(1);
    st.undoMove(s1);
    expect(st.tubes[0].balls[1].ice).toBe(2);
  });
});

describe('Vine processor', () => {
  it('vine table: Lv5 1, Lv71 2, Lv89 3, Lv120 4', () => {
    expect([4, 5, 70, 71, 89, 120].map(vineCountForLevel)).toEqual([0, 1, 1, 2, 3, 4]);
  });

  it('vine tube blocks in/out, completion unlocks exactly one, undo rolls it back', () => {
    const st = BoardState.fromColors([[1, 1, 1], [1], [2, 3], [3, 2]], 4);
    st.tubes[2].vine = true;
    st.tubes[3].vine = true;
    expect(st.canSelectSource(2)).toBe(false);
    expect(st.canImport(0, 3)).toBe(false);
    const step = st.applyMove(1, 0);
    expect(step.unlockedVineTubeIds).toEqual([2]);
    expect(st.tubes[2].vine).toBeUndefined();
    expect(st.tubes[3].vine).toBe(true);
    st.undoMove(step);
    expect(st.tubes[2].vine).toBe(true);
  });
});

describe('LimitOut processor', () => {
  it('a limited tube exports exactly 4 times, then locks; undo returns one use', () => {
    const L = lvl([[1, 2, 3, 4], [], [], [], []]);
    limitOutProcessor.apply(L, new Rng(1));
    const i = L.tubes.findIndex((t) => t.limitOut !== undefined);
    expect(L.tubes[i].limitOut).toBe(LIMIT_OUT_LAYERS);
    const st = new BoardState(L.tubes);
    const steps = [1, 2, 3, 4].map((k) => st.applyMove(i, k));
    expect(st.tubes[i].limitOut).toBe(0);
    expect(st.canSelectSource(i)).toBe(false);
    st.undoMove(steps[3]);
    expect(st.tubes[i].limitOut).toBe(1);
    expect(steps[0].limitOutTubeId).toBe(i);
  });
});

describe('Magnet processor', () => {
  it('magnet ball landing in a pure tube teleports same-color balls and fills it; atomic undo restores slots', () => {
    const st = BoardState.fromColors([[1], [2, 1, 3], [1, 4], [1]], 4);
    st.tubes[0].balls[0].magnet = true;
    const magId = st.tubes[0].balls[0].id;
    const before = st.exactKey();
    const move = st.applyMove(0, 3);
    const mag = resolveMagnet(st, move)!;
    expect(mag.kind).toBe('magnet');
    expect(st.tubes[3].balls.map((b) => b.color)).toEqual([1, 1, 1, 1]);
    expect(mag.wasTargetCompletedAfter).toBe(true);
    expect(st.tubes[1].balls.map((b) => b.color)).toEqual([2, 3]);
    undoMagnet(st, mag, magId);
    st.undoMove(move);
    expect(st.exactKey()).toBe(before);
    expect(st.tubes[0].balls[0].magnet).toBe(true);
  });

  it('no teleport when the landing tube is mixed', () => {
    const st = BoardState.fromColors([[1], [2, 1], []], 4);
    st.tubes[0].balls[0].magnet = true;
    const move = st.applyMove(0, 1);
    expect(resolveMagnet(st, move)).toBeNull();
  });
});

describe('FortuneCookie processor', () => {
  it('triggers once when the bound color tube is sealed', () => {
    const st = BoardState.fromColors([[5, 5, 5], [5]], 4);
    const step = st.applyMove(1, 0);
    expect(cookieTriggered(st, step, 5, false)).toBe(true);
    expect(cookieTriggered(st, step, 5, true)).toBe(false);
    expect(cookieTriggered(st, step, 3, false)).toBe(false);
  });
});

describe('All 7 processors produce solver-verified boards', () => {
  it('registry contains every variant flag', () => {
    const flags = POST_PROCESSORS.map((p) => p.flag).reduce((a, b) => a | b, 0);
    expect(flags).toBe(0b1111111);
  });
  for (const p of POST_PROCESSORS) {
    it(`${p.name} board is solvable`, () => {
      const L = customLevel(7, 2, 4, p.flag, 'test');
      expect(L.flags & p.flag).toBe(p.flag);
      const r = BallSortSolver.solve(new BoardState(L.tubes));
      expect(r.status).toBe('Solved');
      if (p.flag === AdditionalModeFlags.Cookie) expect(L.cookieColor).toBeGreaterThan(0);
    });
  }
});
