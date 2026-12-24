import { describe, expect, it } from 'vitest';
import { BehavioralFeedbackRules } from '../src/systems/behavioralFeedback';
import { POSITIVE_FEEDBACK } from '../src/core/constants';

describe('BehavioralFeedbackRules', () => {
  it('uses the documented positive_feedback baseline', () => {
    expect(POSITIVE_FEEDBACK).toEqual({ interval_steps: 3, start_step: 8, completion_rate: 0.7 });
  });

  it('climbs Good → Amazing → Excellent → Unbelievable → Perfect within the interval window', () => {
    const f = new BehavioralFeedbackRules();
    const words: string[] = [];
    const voices: string[] = [];
    let step = 0;
    for (let k = 0; k < 6; k++) {
      step += k === 0 ? 1 : 2; // every full tube 2 steps apart (≤ interval_steps)
      const ev = f.onTubeFull(step, k + 1, 0.9)!;
      words.push(ev.word);
      voices.push(ev.voice);
    }
    expect(words).toEqual(['Good!', 'Amazing!', 'Excellent!', 'Unbelievable!', 'Perfect!', 'Perfect!']);
    expect(voices).toEqual(['01_good', '03_amazing', '04_excellent', '05_unbelievable', '06_perfect', '06_perfect']);
  });

  it('a gap larger than interval_steps resets the combo to 1', () => {
    const f = new BehavioralFeedbackRules();
    expect(f.onTubeFull(10, 1, 0.5)!.combo).toBe(1);
    expect(f.onTubeFull(13, 2, 0.5)!.combo).toBe(2); // gap 3 == interval → keeps chaining
    expect(f.onTubeFull(17, 3, 0.5)!.combo).toBe(1); // gap 4 > 3 → reset
  });

  it('ExcludeInitialColor ignores tubes sealed at spawn', () => {
    const f = new BehavioralFeedbackRules();
    f.excludeInitialColor(5);
    expect(f.onTubeFull(1, 5, 0.1)).toBeNull();
    expect(f.onTubeFull(2, 6, 0.1)!.combo).toBe(1);
  });

  it('single early completions stay quiet until start_step or completion_rate; chains always praise', () => {
    const f = new BehavioralFeedbackRules();
    expect(f.onTubeFull(3, 1, 0.2)!.praise).toBe(false);
    expect(f.onTubeFull(5, 2, 0.3)!.praise).toBe(true); // combo 2
    const g = new BehavioralFeedbackRules();
    expect(g.onTubeFull(8, 1, 0.1)!.praise).toBe(true); // reached start_step
    const k = new BehavioralFeedbackRules();
    expect(k.onTubeFull(2, 1, 0.7)!.praise).toBe(true); // reached completion_rate
  });

  it('each full tube emits 3 fly-stars; undo breaks the streak', () => {
    const f = new BehavioralFeedbackRules();
    expect(f.onTubeFull(8, 1, 0.5)!.stars).toBe(3);
    f.onUndo();
    expect(f.onTubeFull(9, 2, 0.5)!.combo).toBe(1);
  });

  it('counts started steps', () => {
    const f = new BehavioralFeedbackRules();
    f.onMoveStarted();
    expect(f.onMoveStarted()).toBe(2);
  });
});
