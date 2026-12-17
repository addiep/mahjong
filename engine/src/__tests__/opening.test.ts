import { describe, it, expect } from 'vitest';
import {
  DEAL_STEPS, RING_STACKS, breakStack, dealtTo, looseStacks, looseTileStack, throwDice, wallSeatFor,
  wallStart, wallView, type WallCut,
} from '../opening.js';
import { buildWall } from '../wall.js';
import { createGameState, DEFAULT_CONFIG } from '../game-state.js';

const count = (view: ReturnType<typeof wallView>) =>
  view.reduce((n, s) => n + +s.top + +s.bottom + +s.loose, 0);

const cuts: WallCut[] = [0, 1, 2, 3].flatMap(wallSeat =>
  Array.from({ length: 11 }, (_, i) => ({ wallSeat: wallSeat as WallCut['wallSeat'], count: i + 2 })));

describe('dice', () => {
  it('throws two dice from 1 to 6', () => {
    expect(throwDice(() => 0)).toEqual([1, 1]);
    expect(throwDice(() => 0.999)).toEqual([6, 6]);
  });

  it('counts East as 1, round the players in seat order', () => {
    expect([1, 2, 3, 4, 5, 11].map(wallSeatFor)).toEqual([0, 1, 2, 3, 0, 2]);
  });

  it('numbers the walls clockwise: East, North, West, South', () => {
    expect([0, 3, 2, 1].map(s => wallStart(s as WallCut['wallSeat']))).toEqual([0, 18, 36, 54]);
  });

  it('breaks at the counted stack', () => {
    expect(breakStack({ wallSeat: 0, count: 2 })).toBe(1);
    expect(looseStacks({ wallSeat: 0, count: 2 })).toEqual([RING_STACKS - 2, 0]);
  });
});

describe('the deal', () => {
  it('gives East 14 and everyone else 13, using 53 different tiles', () => {
    expect([0, 1, 2, 3].map(s => dealtTo(s, DEAL_STEPS.length))).toEqual([14, 13, 13, 13]);
    const all = DEAL_STEPS.flatMap(s => s.tiles);
    expect(new Set(all).size).toBe(53);
  });
});

describe('wall view', () => {
  it('always shows as many tiles as the game holds', () => {
    for (const cut of cuts) {
      expect(count(wallView({ cut, broken: false }))).toBe(144);
      expect(count(wallView({ cut, dealSteps: 0 }))).toBe(144);
      expect(count(wallView({ cut, dealSteps: DEAL_STEPS.length }))).toBe(91);
      for (let replacements = 0; replacements <= 8; replacements++) {
        for (const remaining of [91 - replacements, 40, 3, 0]) {
          expect(count(wallView({ cut, remaining, replacements }))).toBe(remaining);
        }
      }
    }
  });

  it('looks the same at the end of the deal as at the start of play', () => {
    for (const cut of cuts) {
      expect(wallView({ cut, remaining: 91 }))
        .toEqual(wallView({ cut, dealSteps: DEAL_STEPS.length }));
    }
  });
});

describe('loose tiles', () => {
  it('goes in pairs: two up, then one, until both are used and two more are set up', () => {
    for (const cut of cuts) {
      for (let replacements = 0; replacements <= 30; replacements++) {
        const view = wallView({ cut, remaining: 91 - replacements, replacements });
        const loose = view.flatMap((s, i) => (s.loose ? [i] : []));
        expect(loose).toHaveLength(replacements % 2 === 0 ? 2 : 1);
        // They rest on stacks that stand two high, so no stray single tile.
        for (const i of loose) expect(view[i]!.top && view[i]!.bottom).toBe(true);
        // Every other stack at the end of the wall is whole too, or gone.
        const odd = view.filter(s => s.top !== s.bottom);
        expect(odd.length).toBeLessThanOrEqual(1);
      }
    }
  });

  it('keeps one stack between the pair, at the end of the wall', () => {
    for (const cut of cuts) {
      for (const replacements of [0, 2, 4, 10]) {
        const [a, b] = [0, 1].map(i => looseTileStack(cut, replacements + i));
        expect((b! - a! + RING_STACKS) % RING_STACKS).toBe(2);
      }
    }
  });
});

describe('the hand reaching for a loose tile', () => {
  it('always finds exactly one loose tile leaving, at every replacement', () => {
    for (const cut of cuts) {
      for (let r = 0; r <= 30; r++) {
        const before = wallView({ cut, remaining: 91 - r, replacements: r });
        const after = wallView({ cut, remaining: 90 - r, replacements: r + 1 });
        expect(before.filter((s, i) => s.loose && !after[i]!.loose)).toHaveLength(1);
      }
    }
  });
});

describe('replacement count', () => {
  it('matches the bonus tiles set aside in the opening hands', () => {
    for (let i = 0; i < 50; i++) {
      const state = createGameState(DEFAULT_CONFIG, buildWall(4, false), ['a', 'b', 'c', 'd']);
      const bonus = state.players.reduce((n, p) => n + p.bonusTiles.length, 0);
      expect(state.wall.replacementsDrawn ?? 0).toBe(bonus);
    }
  });
});
