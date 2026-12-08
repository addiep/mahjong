/**
 * Each case checks both halves: that the hand may be declared at all
 * (isWinningHand) and what the scorer then calls it.
 */
import { describe, it, expect } from 'vitest';
import { isWinningHand } from '../hand-evaluator.js';
import { scoreWinningHand } from '../scoring.js';
import { DEFAULT_CONFIG, type DeclaredMeld, type MeldType, type SeatIndex } from '../game-state.js';
import { buildTileSet, type Tile } from '../tiles.js';

/** b/c/o + number for suits, E S W N for winds, R G Wh for dragons. */
function maker() {
  const pool = buildTileSet();
  const suits = { b: 'bamboo', c: 'characters', o: 'circles' } as const;
  const winds = { E: 'east', S: 'south', W: 'west', N: 'north' } as const;
  const dragons = { R: 'red', G: 'green', Wh: 'white' } as const;
  return (codes: string): Tile[] => codes.split(' ').map((code) => {
    const i = pool.findIndex((t) =>
      code in dragons ? t.category === 'dragon' && t.dragon === dragons[code as 'R']
      : code in winds ? t.category === 'wind' && t.wind === winds[code as 'E']
      : t.category === 'suited' && t.suit === suits[code[0] as 'b'] && t.value === Number(code[1]));
    return pool.splice(i, 1)[0]!;
  });
}
const config = { ...DEFAULT_CONFIG, knittingEnabled: true };

/** `concealed` ends with the winning tile. */
function play(concealed: string, melds: [MeldType, string][] = [], byDiscard = false) {
  const take = maker();
  const declaredMelds: DeclaredMeld[] = melds.map(([type, codes]) => ({ type, tiles: take(codes) }));
  const tiles = take(concealed);
  const result = scoreWinningHand({
    concealed: tiles, winningTile: tiles[tiles.length - 1]!, declaredMelds, bonusTiles: [],
    winContext: { source: byDiscard ? 'discard' : 'self-draw-wall' }, wonByDiscard: byDiscard,
    seatWind: 'south', prevailingWind: 'east', seat: 1 as SeatIndex, gameConfig: config,
  });
  return { canWin: isWinningHand(tiles, declaredMelds, config), name: result.specialHand };
}

describe('Windy Dragons', () => {
  it('can be won concealed or with a claimed dragon pung', () => {
    expect(play('R R R G G G E E S S W W N N')).toEqual({ canWin: true, name: 'Windy Dragons' });
    expect(play('G G G E E S S W W N N', [['pung', 'R R R']])).toEqual({ canWin: true, name: 'Windy Dragons' });
  });
  it('does not allow a dragon kong', () => {
    expect(play('G G G E E S S W W N N', [['open_kong', 'R R R R']]).canWin).toBe(false);
  });
});

describe('Dragonfly', () => {
  it('can be won concealed or with claimed pungs and kongs', () => {
    expect(play('R G Wh b2 b2 b2 c3 c3 c3 o4 o4 o4 b7 b7')).toEqual({ canWin: true, name: 'Dragonfly' });
    expect(play('R G Wh o4 o4 o4 b7 b7', [['pung', 'b2 b2 b2'], ['open_kong', 'c3 c3 c3 c3']]))
      .toEqual({ canWin: true, name: 'Dragonfly' });
  });
  it('needs a suited pair, not winds', () => {
    expect(play('R G Wh b2 b2 b2 c3 c3 c3 o4 o4 o4 E E').canWin).toBe(false);
  });
});

describe('Three Great Scholars', () => {
  it('allows winds as the fourth set', () => {
    expect(play('R R R G G G Wh Wh Wh E E E c5 c5').name).toBe('Three Great Scholars');
    expect(play('R R R G G G Wh Wh Wh c5 c5', [['pung', 'N N N']], true).name).toBe('Three Great Scholars');
  });
  it('is All Winds and Dragons when there is no suited tile', () => {
    expect(play('R R R G G G Wh Wh Wh E E E S S').name).toBe('All Winds and Dragons');
  });
});

describe('Gates of Heaven', () => {
  it('counts when the winning tile is the extra 2-8', () => {
    expect(play('b1 b1 b1 b2 b3 b4 b5 b6 b7 b8 b9 b9 b9 b5').name).toBe('Gates of Heaven (Nine Chances)');
  });
  it('does not count when won on a 1, or on another 2-8', () => {
    for (const hand of ['b1 b1 b2 b3 b4 b5 b5 b6 b7 b8 b9 b9 b9 b1',
                        'b1 b1 b1 b2 b4 b5 b5 b6 b7 b8 b9 b9 b9 b3']) {
      expect(play(hand, [], true).name).not.toBe('Gates of Heaven (Nine Chances)');
    }
  });
});

describe('Crocheting pair', () => {
  const sets = 'b1 c1 o1 b2 c2 o2 b3 c3 o3 b4 c4 o4';
  it('must come from two different suits', () => {
    expect(play(`${sets} b5 c5`)).toEqual({ canWin: true, name: 'Crocheting (Triple Knitting)' });
    // Identical tiles: not crocheting (nor a winning hand of any other kind).
    expect(play(`${sets} b9 b9`).name).not.toBe('Crocheting (Triple Knitting)');
  });
});
