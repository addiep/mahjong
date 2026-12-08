/**
 * Display grouping for knitting and crocheting hands (the K and C buttons).
 *
 * Purely a way of laying out one player's own concealed tiles: pairs or sets
 * first, tiles still waiting for a partner next, and the ones to throw last.
 * Nothing here affects the rules.
 *
 * Tiles keep their incoming order within each group, so pass them already
 * sorted into display order.
 */

import { type Suit, type SuitedTile, type SuitedValue, type Tile, SUITS, SUITED_VALUES, isSuited } from './tiles.js';

export type KnitMode = 'knitting' | 'crocheting';
export type SuitPair = readonly [Suit, Suit];

export interface KnitGroups {
  /** Left to right; no group is empty. */
  readonly groups: Tile[][];
  /** Knitting only: the two suits chosen. Feed back in to keep them on ties. */
  readonly suits?: SuitPair | undefined;
}

/**
 * Which views are worth offering: knitting with five or more tiles in each of
 * two suits, crocheting with four or more in all three.
 */
export function knitCandidates(tiles: readonly Tile[]): Record<KnitMode, boolean> {
  const counts = SUITS.map((s) => tiles.filter((t) => isSuited(t) && t.suit === s).length);
  return {
    knitting: counts.filter((n) => n >= 5).length >= 2,
    crocheting: counts.every((n) => n >= 4),
  };
}

const SUIT_PAIRS: readonly SuitPair[] = SUITS.flatMap((a, i) =>
  SUITS.slice(i + 1).map((b): SuitPair => [a, b]),
);

function suitedOf(tiles: readonly Tile[], value: SuitedValue, suit: Suit): SuitedTile[] {
  return tiles.filter((t): t is SuitedTile => isSuited(t) && t.value === value && t.suit === suit);
}

function pairCount(tiles: readonly Tile[], [a, b]: SuitPair): number {
  return SUITED_VALUES.reduce<number>(
    (n, v) => n + Math.min(suitedOf(tiles, v, a).length, suitedOf(tiles, v, b).length), 0);
}

/**
 * The two suits with the most pairs, then the most tiles. The previous choice
 * is kept unless another has strictly more pairs.
 */
function chooseSuits(tiles: readonly Tile[], previous?: SuitPair): SuitPair {
  const held = ([a, b]: SuitPair) =>
    tiles.filter((t) => isSuited(t) && (t.suit === a || t.suit === b)).length;
  const best = [...SUIT_PAIRS].sort(
    (x, y) => pairCount(tiles, y) - pairCount(tiles, x) || held(y) - held(x),
  )[0]!;
  return previous && pairCount(tiles, previous) >= pairCount(tiles, best) ? previous : best;
}

export function knitGroups(tiles: readonly Tile[], mode: KnitMode, previous?: SuitPair): KnitGroups {
  const used = new Set<Tile>();
  const take = (group: Tile[]) => { group.forEach((t) => used.add(t)); return group; };
  const rest = () => tiles.filter((t) => !used.has(t));
  const groups: Tile[][] = [];

  if (mode === 'knitting') {
    const suits = chooseSuits(tiles, previous);
    const [a, b] = suits;
    for (const v of SUITED_VALUES) {
      const as = suitedOf(tiles, v, a);
      const bs = suitedOf(tiles, v, b);
      for (let i = 0; i < Math.min(as.length, bs.length); i++) groups.push(take([as[i]!, bs[i]!]));
    }
    groups.push(take(rest().filter((t) => isSuited(t) && (t.suit === a || t.suit === b))));
    groups.push(rest());
    return { groups: groups.filter((g) => g.length > 0), suits };
  }

  // Crocheting: complete sets of three first...
  for (const v of SUITED_VALUES) {
    const bySuit = SUITS.map((s) => suitedOf(tiles, v, s));
    const sets = Math.min(...bySuit.map((x) => x.length));
    for (let i = 0; i < sets; i++) groups.push(take(bySuit.map((x) => x[i]!)));
  }
  // ...then twos from different suits...
  for (const v of SUITED_VALUES) {
    for (;;) {
      const two = SUITS.map((s) => suitedOf(rest(), v, s)[0])
        .filter((t): t is SuitedTile => t !== undefined);
      if (two.length < 2) break;
      groups.push(take(two.slice(0, 2)));
    }
  }
  // ...then one identical two, which can only serve as the final pair.
  for (const t of rest()) {
    if (!isSuited(t)) continue;
    const same = suitedOf(rest(), t.value, t.suit);
    if (same.length >= 2) { groups.push(take(same.slice(0, 2))); break; }
  }
  // Singles that could still be built on; honours and spare copies go last.
  const placed = new Set([...used].filter(isSuited).map((t) => `${t.suit}-${t.value}`));
  const singles: Tile[] = [];
  for (const t of rest()) {
    if (!isSuited(t)) continue;
    const key = `${t.suit}-${t.value}`;
    if (!placed.has(key)) { singles.push(t); placed.add(key); }
  }
  groups.push(take(singles));
  groups.push(rest());
  return { groups: groups.filter((g) => g.length > 0) };
}
