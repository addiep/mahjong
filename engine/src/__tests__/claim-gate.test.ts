/** The clock on claim windows, and what a false claim costs. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ClaimGate, REACH_MS } from '../claim-gate.js';
import { GameRunner, type PlayerController } from '../game-runner.js';
import { dispatch } from '../turn-engine.js';
import { DEFAULT_CONFIG, type GameState, type PlayerState, type SeatIndex } from '../game-state.js';
import { buildTileSet, type Wind } from '../tiles.js';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const subject = { seat: 1 as SeatIndex, source: 'wall' as const };
// random() = 0 gives the shortest hand.
const gate = () => new ClaimGate(() => {}, () => 0);

const settled = (p: Promise<void>) => {
  const flag = { done: false };
  void p.then(() => { flag.done = true; });
  return flag;
};

describe('ClaimGate', () => {
  it('waits for the next player to send their own hand', async () => {
    const g = gate();
    g.open({ ...subject, byHand: true });
    void g.wait(1);
    const done = settled(g.settle());
    await vi.advanceTimersByTimeAsync(600_000);
    expect(done.done).toBe(false);
    expect(g.view()).toMatchObject({ stage: 'ready', deal: 'wait', progress: 0 });
    g.answer(1, false);
    expect(g.view()).toMatchObject({ stage: 'reaching', deal: 'gone', remainingMs: REACH_MS.min });
    await vi.advanceTimersByTimeAsync(REACH_MS.min + REACH_MS.grace);
    expect(done.done).toBe(true);
  });

  it('keeps a hand not yet sent where it is while someone else chooses', async () => {
    const g = gate();
    g.open({ ...subject, byHand: true });
    void g.wait(1);
    void g.wait(2);
    expect(g.freeze(2)).toBe(true);
    g.answer(1, false);
    expect(g.view()).toMatchObject({ stage: 'frozen', progress: 0 });
    g.thaw(2);
    expect(g.view()).toMatchObject({ stage: 'reaching', remainingMs: REACH_MS.min });
  });

  it('does not leave another claim hanging on an unsent hand', async () => {
    const g = gate();
    g.open({ ...subject, byHand: true });
    const next = settled(g.wait(1));
    g.claimed();
    await vi.advanceTimersByTimeAsync(REACH_MS.min + REACH_MS.grace);
    expect(next.done).toBe(true);
  });

  it('holds an unclaimed window for the whole reach', async () => {
    const g = gate();
    g.open(subject);
    const done = settled(g.settle());
    await vi.advanceTimersByTimeAsync(REACH_MS.min);
    expect(done.done).toBe(false);
    await vi.advanceTimersByTimeAsync(REACH_MS.grace);
    expect(done.done).toBe(true);
    expect(g.view()).toBeUndefined();
  });

  it('takes five to seven seconds', () => {
    const slow = new ClaimGate(() => {}, () => 0.999);
    slow.open(subject);
    expect(slow.view()!.remainingMs).toBeGreaterThan(6990);
    expect(slow.view()!.remainingMs).toBeLessThanOrEqual(7000);
  });

  it('stops while someone chooses, and keeps the time left for the others', async () => {
    const g = gate();
    g.open(subject);
    const a = settled(g.wait(1));
    const b = settled(g.wait(2));
    await vi.advanceTimersByTimeAsync(1000);
    expect(g.freeze(1)).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(b.done).toBe(false);
    expect(g.view()).toMatchObject({ stage: 'frozen', remainingMs: REACH_MS.min - 1000, choosing: [1] });

    g.answer(1, true);
    expect(g.view()).toMatchObject({ stage: 'withdrawing', remainingMs: REACH_MS.min - 1000 });
    expect(g.view()!.progress).toBeCloseTo(1000 / REACH_MS.min);
    await vi.advanceTimersByTimeAsync(REACH_MS.min - 1100);
    expect(b.done).toBe(false);
    await vi.advanceTimersByTimeAsync(400);
    expect(b.done).toBe(true);
    expect(a.done).toBe(false);
  });

  it('carries on where it stopped after someone backs out', async () => {
    const g = gate();
    g.open(subject);
    const a = settled(g.wait(1));
    await vi.advanceTimersByTimeAsync(2000);
    g.freeze(1);
    await vi.advanceTimersByTimeAsync(5000);
    g.thaw(1);
    expect(g.view()).toMatchObject({ stage: 'reaching', remainingMs: REACH_MS.min - 2000 });
    await vi.advanceTimersByTimeAsync(REACH_MS.min - 2000 + REACH_MS.grace);
    expect(a.done).toBe(true);
  });

  it('refuses a press once the hand is home', async () => {
    const g = gate();
    g.open(subject);
    void g.wait(1);
    await vi.advanceTimersByTimeAsync(REACH_MS.min + REACH_MS.grace);
    expect(g.freeze(1)).toBe(false);
  });

  it('withdraws quickly when nobody is left to better a claim', async () => {
    const g = gate();
    g.open(subject);
    g.claimed();
    const done = settled(g.settle());
    await vi.advanceTimersByTimeAsync(REACH_MS.withdraw);
    expect(done.done).toBe(true);
  });
});

// --- With the runner and engine -----

const PLAIN = buildTileSet().filter(t => t.category === 'suited');

function claimWindow(): GameState {
  const winds: Wind[] = ['east', 'south', 'west', 'north'];
  const players: PlayerState[] = winds.map((seatWind, i) => ({
    name: `P${i}`, seat: i as SeatIndex, seatWind,
    concealed: PLAIN.slice(i * 13, i * 13 + 13), melds: [], bonusTiles: [], score: 0,
  }));
  return {
    config: { ...DEFAULT_CONFIG, playerCount: 4, assistedClaims: false },
    players,
    wall: { live: [PLAIN[90]!], dead: [] },
    discardPool: [PLAIN[99]!],
    currentSeat: 0,
    phase: 'CLAIM_WINDOW',
    prevailingWind: 'east',
    handNumber: 0,
    handResult: null,
    claimWindow: { responses: [{ type: 'pass' }, null, null, null] },
    robbingKong: null,
  };
}

describe('GameRunner with a ClaimGate', () => {
  it('does not draw the next tile until the hand is home', async () => {
    const passer: PlayerController = {
      getDiscardAction: () => new Promise(() => {}),
      getClaimDecision: async () => ({ type: 'pass' }),
    };
    const g = gate();
    const runner = new GameRunner(claimWindow(), [passer, passer, passer, passer], () => {}, g);
    void runner.run();
    await vi.advanceTimersByTimeAsync(REACH_MS.min - 100);
    expect(runner.getState().phase).toBe('CLAIM_WINDOW');
    await vi.advanceTimersByTimeAsync(100 + REACH_MS.grace);
    expect(runner.getState()).toMatchObject({ phase: 'DISCARDING', currentSeat: 1 });
    runner.stop();
  });
});

describe('false claims', () => {
  it('counts as a pass and bars the player from Mah Jong', () => {
    let s = dispatch(claimWindow(), { type: 'CLAIM_RESPONSE', seat: 2, decision: { type: 'false' } });
    expect(s.falseClaimers).toEqual([2]);
    expect(s.claimWindow!.responses[2]).toEqual({ type: 'false' });
    expect(() => dispatch({ ...s, phase: 'DISCARDING', currentSeat: 2 }, { type: 'DECLARE_WIN' }))
      .toThrow(/barred/);
    s = dispatch(s, { type: 'CLAIM_RESPONSE', seat: 1, decision: { type: 'pass' } });
    s = dispatch(s, { type: 'CLAIM_RESPONSE', seat: 3, decision: { type: 'pass' } });
    expect(s).toMatchObject({ phase: 'DRAWING', currentSeat: 1, falseClaimers: [2] });
  });
});
