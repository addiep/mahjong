import { describe, it, expect } from 'vitest';
import { knitGroups, knitCandidates } from '../knit-groups.js';
import { buildTileSet, tileKey, type Tile } from '../tiles.js';

/** Takes tiles by short code: b3, c3, o3 (circles), E (east wind), R (red). */
function hand(codes: string): Tile[] {
  const pool = buildTileSet();
  const suit = { b: 'bamboo', c: 'characters', o: 'circles' } as const;
  return codes.split(' ').map((code) => {
    const i = pool.findIndex((t) =>
      code === 'E' ? t.category === 'wind' && t.wind === 'east'
      : code === 'R' ? t.category === 'dragon' && t.dragon === 'red'
      : t.category === 'suited' && t.suit === suit[code[0] as 'b'] && t.value === Number(code[1]));
    return pool.splice(i, 1)[0]!;
  });
}
const show = (groups: Tile[][]) =>
  groups.map((g) => g.map((t) =>
    t.category === 'suited' ? `${t.suit === 'circles' ? 'o' : t.suit[0]}${t.value}`
    : t.category === 'wind' ? 'E' : 'R').join(' '));

describe('knitGroups: knitting', () => {
  it('puts pairs first, waiting tiles next and the rest last', () => {
    const r = knitGroups(hand('b2 b3 b5 c3 c5 c7 o4 E R'), 'knitting');
    expect(r.suits).toEqual(['bamboo', 'characters']);
    expect(show(r.groups)).toEqual(['b3 c3', 'b5 c5', 'b2 c7', 'o4 E R']);
  });

  it('keeps the previous suits on a tie', () => {
    const tiles = hand('b3 c3 o3');
    expect(knitGroups(tiles, 'knitting', ['characters', 'circles']).suits).toEqual(['characters', 'circles']);
  });

  it('switches when another two suits have more pairs', () => {
    const tiles = hand('b1 b2 o1 o2 c9');
    expect(knitGroups(tiles, 'knitting', ['bamboo', 'characters']).suits).toEqual(['bamboo', 'circles']);
  });

  it('never loses or repeats a tile', () => {
    const tiles = hand('b3 b3 b3 c3 c3 o3 E E R b9 c9 o9 b1 b1');
    for (const mode of ['knitting', 'crocheting'] as const) {
      const out = knitGroups(tiles, mode).groups.flat();
      expect(out.map(tileKey).sort()).toEqual(tiles.map(tileKey).sort());
      expect(new Set(out.map((t) => t.id)).size).toBe(tiles.length);
    }
  });
});

describe('knitGroups: crocheting', () => {
  it('orders sets of three, then twos, then singles, then discards', () => {
    const r = knitGroups(hand('b2 b6 b7 c2 c4 c6 o2 o4 o6 o1 E R'), 'crocheting');
    expect(show(r.groups)).toEqual(['b2 c2 o2', 'b6 c6 o6', 'c4 o4', 'b7 o1', 'E R']);
  });

  it('does not pair identical tiles: spare copies go last', () => {
    const r = knitGroups(hand('b4 b4 b4 c8'), 'crocheting');
    expect(show(r.groups)).toEqual(['b4 c8', 'b4 b4']);
  });
});

describe('knitCandidates', () => {
  it('offers knitting at five tiles in each of two suits, not four', () => {
    expect(knitCandidates(hand('b1 b2 b3 b4 b5 c1 c2 c3 c4 c5 E'))).toEqual({ knitting: true, crocheting: false });
    expect(knitCandidates(hand('b1 b2 b3 b4 b5 c1 c2 c3 c4 E'))).toEqual({ knitting: false, crocheting: false });
  });

  it('offers crocheting only with two complete sets of three', () => {
    expect(knitCandidates(hand('b1 c1 o1 b7 c7 o7 E')).crocheting).toBe(true);
    expect(knitCandidates(hand('b1 c1 o1 b7 c7 E')).crocheting).toBe(false);
    // Plenty of every suit, but no set: the hand that used to show C.
    expect(knitCandidates(hand('b3 b5 b6 b6 c2 c4 c8 c8 o1 o3 o4 o8 R')).crocheting).toBe(false);
  });

  it('counts a repeated set twice', () => {
    expect(knitCandidates(hand('b1 b1 c1 c1 o1 o1')).crocheting).toBe(true);
  });
});
