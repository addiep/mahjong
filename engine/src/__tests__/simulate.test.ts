/**
 * Module 4.8 -- simulator and tuning tests.
 */
import { describe, it, expect } from 'vitest';
import { simulate, compare } from '../ai/simulate.js';
import { makeTuning, DEFAULT_TUNING, activeTuning, withTuning } from '../ai/tuning.js';

describe('AiTuning', () => {
  it('makeTuning with no overrides equals the defaults', () => {
    expect(makeTuning()).toEqual(DEFAULT_TUNING);
  });

  it('withTuning swaps the active tuning and restores it, even on a throw', () => {
    const t = makeTuning({ dirtySwitchTurn: 99 });
    expect(activeTuning().dirtySwitchTurn).toBe(5);
    withTuning(t, () => expect(activeTuning().dirtySwitchTurn).toBe(99));
    expect(activeTuning().dirtySwitchTurn).toBe(5);
    expect(() => withTuning(t, () => { throw new Error('x'); })).toThrow('x');
    expect(activeTuning().dirtySwitchTurn).toBe(5);
  });
});

describe('simulate', () => {
  const a = { label: 'A', tuning: makeTuning() };
  const b = { label: 'B', tuning: makeTuning({ chowMode: 'standard' }) };

  it('is reproducible for the same seed', async () => {
    const r1 = await simulate([a, b], { hands: 6, seed: 7 });
    const r2 = await simulate([a, b], { hands: 6, seed: 7 });
    expect(r2.outcomes).toEqual(r1.outcomes);
  });

  it('is zero-sum under traditional paying and gives each variant two seats', async () => {
    const r = await simulate([a, b], { hands: 6, seed: 3 });
    for (const o of r.outcomes) {
      expect(o.seats.reduce((t, s) => t + s.net, 0)).toBe(0);
      expect(o.seats.filter(s => s.variant === 0)).toHaveLength(2);
    }
  });

  it('identical variants show no systematic difference (identical play, paired deals)', async () => {
    const same = { label: 'A2', tuning: makeTuning() };
    const r = await simulate([a, same], { hands: 8, seed: 11 });
    const c = compare(r);
    // Same AI on every seat: the only differences are seat position, which rotates.
    expect(Math.abs(c.winRateDiff)).toBeLessThan(0.5);
    expect(r.variants[0]!.seatHands + r.variants[1]!.seatHands).toBe(32);
  });

  it('different tunings change behaviour', async () => {
    const r1 = await simulate([a, a], { hands: 6, seed: 5 });
    const r2 = await simulate([b, b], { hands: 6, seed: 5 });
    expect(JSON.stringify(r1.outcomes)).not.toBe(JSON.stringify(r2.outcomes));
  });
});
