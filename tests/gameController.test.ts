import { describe, expect, it } from 'vitest';
import { GameController, type AudioPort, type HapticPort } from '../src/systems/gameController';
import { GameClock } from '../src/systems/clock';
import { BoardState } from '../src/core/boardState';
import { FullTubeEffectId, GameMode, type LevelData } from '../src/core/types';
import { transferEndTime } from '../src/renderer/motion';

function harness(cols: number[][], cap = 4) {
  let t = 0;
  const clock = new GameClock(() => t);
  const sfx: Array<{ t: number; k: string; pitch?: number }> = [];
  const voice: Array<{ t: number; k: string }> = [];
  const hap: Array<{ t: number; n: string }> = [];
  const audio: AudioPort = {
    playSfx: (k, o) => sfx.push({ t, k, pitch: o?.pitch }),
    playLand: () => sfx.push({ t, k: 'land' }),
    playVoice: (k) => voice.push({ t, k }),
  };
  const haptic: HapticPort = { fire: (n) => hap.push({ t, n }) };
  const praise: Array<{ t: number; w: string }> = [];
  let won = -1;
  const g = new GameController(audio, haptic, { onPraise: (e) => praise.push({ t, w: e.word }), onWin: () => (won = t), hudStarTarget: () => ({ x: 300, y: 30 }) }, clock);
  g.inventory = { shuffle: 2, addTube: 2 };
  g.setBoardRects({ x: 0, y: 60, w: 345, h: 500 }, { x: 0, y: 48, w: 345, h: 540 }, 60);
  const st = BoardState.fromColors(cols, cap);
  const level: LevelData = { key: 'T', mode: GameMode.Normal, level: 99, flags: 0, capacity: cap, colors: cols.length, empties: 1, seed: 3, tubes: st.tubes };
  g.load(level);
  g.skipSpawn();
  const advance = (ms: number) => {
    for (let k = 0; k < ms; k += 5) {
      t += 5;
      g.update(5);
    }
  };
  return { g, sfx, voice, hap, praise, advance, now: () => t, won: () => won };
}

describe('GameController gesture state machine', () => {
  it('select → cancel → switch selection, invalid locked tap shakes', () => {
    const h = harness([[1, 2], [3, 4], []]);
    h.g.tapTube(0);
    expect(h.g.selected).toBe(0);
    h.g.tapTube(0);
    expect(h.g.selected).toBe(-1);
    h.g.tapTube(0);
    h.g.tapTube(1); // not a legal target but a legal source → seamless switch
    expect(h.g.selected).toBe(1);
    h.g.state.tubes[0].vine = true;
    h.g.tapEmpty();
    h.g.tapTube(0);
    expect(h.g.selected).toBe(-1);
    expect(h.hap.some((x) => x.n === 'InvalidLock')).toBe(true);
  });

  it('InFlightReservation: other tube pairs move while the first flight is airborne', () => {
    const h = harness([[1, 2], [3, 2], [4, 1], [5, 3], []]);
    h.g.tapTube(0);
    h.g.tapTube(4); // 2 → empty
    expect(h.g.isReserved(0)).toBe(true);
    h.advance(30);
    h.g.tapTube(2); // unrelated pair while airborne
    h.g.tapTube(4); // T4 is reserved → ignored (frozen), selection stays
    expect(h.g.history).toHaveLength(1);
    h.g.tapEmpty();
    h.g.tapTube(3);
    expect(h.g.selected).toBe(3);
    h.advance(400);
    expect(h.g.isReserved(0)).toBe(false);
  });

  it('k-ball transfer lands the last ball at (k−1)·45 + 220 ms with rising pitch ladder', () => {
    const h = harness([[2, 1, 1, 1], [], [3]]);
    h.g.tapTube(0);
    h.advance(100);
    const t0 = h.now();
    h.g.tapTube(1);
    expect(h.g.state.tubes[1].balls).toHaveLength(3);
    h.advance(500);
    const lands = h.sfx.filter((s) => s.k === 'land').map((s) => s.t - t0);
    expect(lands).toHaveLength(3);
    expect(lands[2]).toBeGreaterThanOrEqual(transferEndTime(3));
    expect(lands[2]).toBeLessThanOrEqual(transferEndTime(3) + 5);
    expect(transferEndTime(3)).toBe(310);
  });

  it('five-track timeline: seal contact + haptic at landing +360 ms (stopper), voice +400, win +1400', () => {
    const h = harness([[1, 1, 1], [1], [2, 2, 2], [2]]);
    h.g.opts.effect = FullTubeEffectId.Stopper;
    h.g.tapTube(1);
    h.advance(100);
    h.g.tapTube(0);
    h.advance(2000);
    const land = h.sfx.find((s) => s.k === 'land')!.t;
    const success = h.sfx.find((s) => s.k === 'pipe_success')!.t;
    const contact = h.hap.find((x) => x.n === 'TubeComplete')!.t;
    expect(success - land).toBeLessThanOrEqual(5);
    expect(contact - land).toBeGreaterThanOrEqual(360);
    expect(contact - land).toBeLessThanOrEqual(365);
    // second completion within interval → combo 2 "Amazing!" + win after 1400 ms
    h.g.tapTube(3);
    h.advance(100);
    h.g.tapTube(2);
    h.advance(2000);
    const land2 = h.sfx.filter((s) => s.k === 'land')[1].t;
    expect(h.praise.map((p) => p.w)).toContain('Amazing!');
    const v = h.voice.find((x) => x.k === '03_amazing')!;
    expect(v.t - land2).toBeGreaterThanOrEqual(400);
    expect(v.t - land2).toBeLessThanOrEqual(405);
    expect(h.won() - land2).toBeGreaterThanOrEqual(1400);
    expect(h.won() - land2).toBeLessThanOrEqual(1405);
    expect(h.hap.some((x) => x.n === 'LevelWin')).toBe(true);
  });

  it('EFFECT_none contact frame is +200 ms', () => {
    const h = harness([[1, 1, 1], [1], [2, 3]]);
    h.g.opts.effect = FullTubeEffectId.None;
    h.g.tapTube(1);
    h.advance(100);
    h.g.tapTube(0);
    h.advance(800);
    const land = h.sfx.find((s) => s.k === 'land')!.t;
    const contact = h.hap.find((x) => x.n === 'TubeComplete')!.t;
    expect(contact - land).toBeGreaterThanOrEqual(200);
    expect(contact - land).toBeLessThanOrEqual(205);
  });

  it('undo restores exactly, consumes a free undo and is not refunded; sealed tube unseals', () => {
    const h = harness([[1, 1, 1], [1], [2, 3]]);
    const before = h.g.state.exactKey();
    h.g.tapTube(1);
    h.advance(100);
    h.g.tapTube(0);
    h.advance(600);
    expect(h.g.tubeVis[0].sealed).toBe(true);
    expect(h.g.undo()).toBe(true);
    expect(h.g.state.exactKey()).toBe(before);
    expect(h.g.undoLeft).toBe(4);
    expect(h.g.tubeVis[0].sealed).toBe(false);
    expect(h.sfx.some((s) => s.k === 'undo')).toBe(true);
  });

  it('add tube: per-level limit 2, consumes inventory', () => {
    const h = harness([[1, 2], [2, 1]]);
    expect(h.g.addTube()).toBe(true);
    h.advance(400);
    expect(h.g.addTube()).toBe(true);
    h.advance(400);
    expect(h.g.addTube()).toBe(false);
    expect(h.g.state.size).toBe(4);
    expect(h.g.inventory.addTube).toBe(0);
  });

  it('shuffle mode: no eligible tube → no charge; eligible → records an undoable shuffle', () => {
    const none = harness([[1, 1, 1, 1], []]);
    expect(none.g.enterShuffleMode()).toBe(false);
    expect(none.g.inventory.shuffle).toBe(2);
    const h = harness([[1, 2, 3, 4], [], [5]]);
    const before = h.g.state.exactKey();
    expect(h.g.enterShuffleMode()).toBe(true);
    h.g.tapTube(0);
    expect(h.g.inventory.shuffle).toBe(1);
    expect(h.g.gateActive()).toBe(true);
    h.advance(1200);
    expect(h.g.state.exactKey()).not.toBe(before);
    expect(h.g.undo()).toBe(true);
    expect(h.g.state.exactKey()).toBe(before);
  });

  it('deadlock: zero legal moves triggers the tip, which escalates after 2 ineffective taps', () => {
    const z = harness([[1, 2, 1, 2], [2, 1, 2, 1]]);
    const got: string[] = [];
    z.g.hooks.onDeadlock = (_i, stage) => got.push(stage);
    z.g.checkDeadlock();
    z.advance(10);
    expect(got).toEqual(['tip']);
    z.g.tapTube(0);
    z.g.tapTube(1);
    expect(got).toEqual(['tip', 'fullscreen']);
  });

  it('camera shake returns to exactly zero', () => {
    const h = harness([[1]]);
    h.g.startShake({ ampWU: 0.025, step: 33, dur: 100 });
    h.advance(50);
    expect(h.g.shakeOffset(h.g.now()).y).not.toBe(0);
    h.advance(60);
    expect(h.g.shakeOffset(h.g.now())).toEqual({ x: 0, y: 0 });
  });

  it('paused clock freezes the whole timeline (ads / background)', () => {
    const h = harness([[1, 1, 1], [1], [2, 3]]);
    h.g.tapTube(1);
    h.advance(100);
    h.g.tapTube(0);
    h.g.clock.pause();
    h.advance(2000);
    expect(h.sfx.some((s) => s.k === 'land')).toBe(false);
    h.g.clock.resume();
    h.advance(300);
    expect(h.sfx.some((s) => s.k === 'land')).toBe(true);
  });
});
