/**
 * Tests for Module 1.8 — Scoring Engine
 */
import { describe, it, expect } from 'vitest';
import { scoreWinningHand, scoreExposedMelds, ScoreInput } from '../scoring.js';
import { DEFAULT_SCORING_CONFIG } from '../scoring-config.js';
import { DEFAULT_CONFIG, GameConfig, DeclaredMeld, MeldType, SeatIndex } from '../game-state.js';
import { WinContext } from '../hand-evaluator.js';
import { Tile, Wind } from '../tiles.js';

// ─── Fabricators ────────────────────────────────────────────────────────
let _id = 0;
const mk = (o: object): Tile => ({ id: `s${_id++}`, ...o } as unknown as Tile);
const B = (v: number) => mk({ category: 'suited', suit: 'bamboo', value: v });
const C = (v: number) => mk({ category: 'suited', suit: 'characters', value: v });
const O = (v: number) => mk({ category: 'suited', suit: 'circles', value: v });
const W = (w: string) => mk({ category: 'wind', wind: w });
const D = (d: string) => mk({ category: 'dragon', dragon: d });
const FL = (f: string) => mk({ category: 'flower', flower: f });
const SE = (s: string) => mk({ category: 'season', season: s });

const x3 = (f: (v: number) => Tile, v: number) => [f(v), f(v), f(v)];
const pr = (f: (v: number) => Tile, v: number) => [f(v), f(v)];
const Wp = (w: string) => [W(w), W(w)];
const D3 = (d: string) => [D(d), D(d), D(d)];
const Dp = (d: string) => [D(d), D(d)];
const dm = (type: MeldType, tiles: Tile[]): DeclaredMeld => ({ type, tiles });

const ctx = (o: Partial<ScoreInput> & { concealed: readonly Tile[]; winningTile: Tile }): ScoreInput => ({
  declaredMelds: [],
  bonusTiles: [],
  winContext: { source: 'self-draw-wall' } as WinContext,
  seatWind: 'south' as Wind,
  prevailingWind: 'east' as Wind,
  seat: 1 as SeatIndex,
  gameConfig: DEFAULT_CONFIG as GameConfig,
  ...o,
});

const score = (o: Partial<ScoreInput> & { concealed: readonly Tile[]; winningTile: Tile }) =>
  scoreWinningHand(ctx(o));

// ─── Base-point arithmetic (under the limit) ──────────────────────────────
describe('normal scoring — base points and doublings', () => {
  it('scores a clean self-drawn hand with one major pung + a chow', () => {
    // pungs Red-dragon, B2, B7 (exposed) + chow B4B5B6 + pair B9, self-drawn.
    const declaredMelds = [dm('pung', x3(B, 7))];
    const concealed = [...D3('red'), ...x3(B, 2), B(4), B(5), B(6), ...pr(B, 9)];
    const r = score({ declaredMelds, concealed, winningTile: concealed[7]! }); // a B5 (in the chow)
    // base: Dred pung 8 + B2 pung 4 + B7 exposed 2 + chow 0 + pair 0 + going 20 + live wall 2 = 36
    expect(r.basePoints).toBe(36);
    // doublings: dragon meld (Dred) 1 + clean 1 = 2
    expect(r.doublings).toBe(2);
    expect(r.total).toBe(144);
    expect(r.specialHand).toBeNull();
  });

  it('treats the winning tile`s pung as exposed when claimed from a discard', () => {
    const declared = [dm('pung', x3(B, 5)), dm('pung', x3(B, 7))];
    const concealed = [...x3(B, 2), B(6), B(7), B(8), ...pr(B, 9)];
    // self-draw: pung B2 concealed (4)
    const self = score({ declaredMelds: declared, concealed, winningTile: concealed[0]! });
    // base: B5 exp 2 + B7 exp 2 + B2 concealed 4 + chow 0 + pair 0 + going 20 + live wall 2 = 30
    expect(self.basePoints).toBe(30);
    expect(self.doublings).toBe(3); // purity ×3
    expect(self.total).toBe(240);

    // discard: pung B2 exposed (2) and no live-wall bonus
    const disc = score({
      declaredMelds: declared, concealed, winningTile: concealed[0]!,
      wonByDiscard: true, winContext: { source: 'discard' },
    });
    // base: 2 + 2 + 2 + 0 + going 20 = 26
    expect(disc.basePoints).toBe(26);
    expect(disc.total).toBe(208);
  });

  it('folds flat per-flower points into base, on top of the complete-set doubling (2026-07-10 change)', () => {
    const declared = [dm('pung', x3(B, 5)), dm('pung', x3(B, 7))];
    const concealed = [...x3(B, 2), B(6), B(7), B(8), ...pr(B, 9)];
    const bonus = [FL('plum'), FL('orchid'), FL('chrysanthemum'), FL('bamboo')];
    const r = score({
      declaredMelds: declared, concealed, winningTile: concealed[0]!, bonusTiles: bonus,
      wonByDiscard: true, winContext: { source: 'discard' },
    });
    expect(r.basePoints).toBe(42);                  // 26 melds/going + 4 flowers × 4 pts, folded in
    expect(r.lines.filter(l => l.label === 'flower')).toHaveLength(4);
    expect(r.bonusTileCount).toBe(4);
    expect(r.doublings).toBe(6);                    // bouquet flowers 3 + purity 3
    expect(r.doublingLines.some(l => l.label === 'bouquet (flowers)')).toBe(true);
    expect(r.total).toBe(1000);                      // 42 × 128 = 5376, capped at limit
  });

  it('doubles a bonus tile\'s points along with the rest of the hand, not just the base (2026-07-10)', () => {
    // Same hand as the very first test in this file (base 36, doublings 2,
    // total 144), plus one flower -- no complete set, so no extra doubling.
    // If bonus points were still added AFTER doubling (the old design), total
    // would be 144 + 4 = 148. Folded in BEFORE doubling, it is (36 + 4) × 4.
    const declaredMelds = [dm('pung', x3(B, 7))];
    const concealed = [...D3('red'), ...x3(B, 2), B(4), B(5), B(6), ...pr(B, 9)];
    const r = score({ declaredMelds, concealed, winningTile: concealed[7]!, bonusTiles: [FL('plum')] });
    expect(r.basePoints).toBe(40);
    expect(r.doublings).toBe(2);
    expect(r.total).toBe(160); // (36 + 4) × 4, NOT 144 + 4 = 148
  });

  it('scores a seat-wind pair', () => {
    // seat wind = South; pung B2, B3, B5 + chow B6B7B8 + pair of South.
    const declaredMelds = [dm('pung', x3(B, 2))];
    const concealed = [...x3(B, 3), ...x3(B, 5), B(6), B(7), B(8), ...Wp('south')];
    const r = score({ declaredMelds, concealed, winningTile: concealed[0]! });
    // base: 2 + 4 + 4 + chow 0 + South pair 2 + going 20 + live wall 2 = 34
    expect(r.basePoints).toBe(34);
  });

  it('prevailing wind pair scores like an own-wind pair (rule change, Todo C 2026-07-02)', () => {
    // seat wind = South (=own wind); prevailing = East.
    // pair of East (prevailing only, not own) scores the 2-point pair.
    const declaredMelds = [dm('pung', x3(B, 2))];
    const concealed = [...x3(B, 3), ...x3(B, 5), B(6), B(7), B(8), W('east'), W('east')];
    const r = score({ declaredMelds, concealed, winningTile: concealed[0]!, seatWind: 'south' });
    // base: 2 + 4 + 4 + chow 0 + East pair 2 + going 20 + live wall 2 = 34
    expect(r.basePoints).toBe(34);
  });
});

// ─── Wind of the round (Todo C, 2026-07-02) ──────────────────────────
describe('wind of the round doublings', () => {
  it('pung of the prevailing wind earns one doubling', () => {
    // seat South, prevailing East; concealed pung of East winds.
    const east3 = [W('east'), W('east'), W('east')];
    const tiles = [...east3, B(4), B(5), B(6), ...x3(B, 7), ...pr(B, 9)];
    const r = score({ declaredMelds: [dm('pung', x3(B, 3))], concealed: tiles, winningTile: tiles[3]!, seatWind: 'south', prevailingWind: 'east' });
    expect(r.doublingLines.some(l => l.label === 'pung/kong of the wind of the round' && l.doublings === 1)).toBe(true);
    // Not also counted as own wind (seat is South).
    expect(r.doublingLines.some(l => l.label === 'pung/kong of dragon or own wind')).toBe(false);
  });

  it('pung of a wind that is both seat and round wind earns two doublings', () => {
    const east3 = [W('east'), W('east'), W('east')];
    const tiles = [...east3, B(4), B(5), B(6), ...x3(B, 7), ...pr(B, 9)];
    const r = score({ declaredMelds: [dm('pung', x3(B, 3))], concealed: tiles, winningTile: tiles[3]!, seatWind: 'east', prevailingWind: 'east', seat: 0 as SeatIndex });
    expect(r.doublingLines.some(l => l.label === 'pung/kong of dragon or own wind' && l.doublings === 1)).toBe(true);
    expect(r.doublingLines.some(l => l.label === 'pung/kong of the wind of the round' && l.doublings === 1)).toBe(true);
  });

  it('pung of a non-prevailing, non-seat wind earns no wind doubling', () => {
    const north3 = [W('north'), W('north'), W('north')];
    const tiles = [...north3, B(4), B(5), B(6), ...x3(B, 7), ...pr(B, 9)];
    const r = score({ declaredMelds: [dm('pung', x3(B, 3))], concealed: tiles, winningTile: tiles[3]!, seatWind: 'south', prevailingWind: 'east' });
    expect(r.doublingLines.some(l => l.label.includes('wind'))).toBe(false);
  });
});

// ─── The limit caps every hand ────────────────────────────────────────
describe('limit cap', () => {
  it('caps a huge concealed pung hand at the limit', () => {
    const concealed = [...x3(B, 2), ...x3(B, 3), ...x3(B, 4), ...x3(B, 5), ...pr(B, 6)];
    const r = score({ concealed, winningTile: concealed[0]! });
    expect(r.total).toBe(DEFAULT_SCORING_CONFIG.limit);
  });
});

// ─── Special / limit hands ───────────────────────────────────────
describe('special & limit hands', () => {
  it('All Pairs Honours scores 1000', () => {
    const concealed = [...pr(B, 1), ...pr(B, 9), ...pr(C, 1), ...pr(C, 9), ...pr(O, 1), ...Wp('east'), ...Dp('red')];
    const r = score({ concealed, winningTile: concealed[0]! });
    expect(r.specialHand).toBe('All Pairs Honours');
    expect(r.total).toBe(1000);
    expect(r.isLimitHand).toBe(true);
  });

  it('seven honour pairs are All Pairs Honours (1000, since 2026-12-17)', () => {
    const concealed = [...Wp('east'), ...Wp('south'), ...Wp('west'), ...Wp('north'), ...Dp('red'), ...Dp('green'), ...Dp('white')];
    const r = score({ concealed, winningTile: concealed[0]! });
    expect(r.specialHand).toBe('All Pairs Honours');
    expect(r.total).toBe(1000);
  });

  it('Heavenly Twins (seven pairs, one suit) scores the limit', () => {
    const concealed = [...pr(B, 1), ...pr(B, 2), ...pr(B, 3), ...pr(B, 4), ...pr(B, 5), ...pr(B, 6), ...pr(B, 7)];
    const r = score({ concealed, winningTile: concealed[0]! });
    expect(r.specialHand).toBe('Heavenly Twins');
    expect(r.total).toBe(1000);
  });

  it('Clean Pairs (one suit + honour pairs) scores half the limit', () => {
    const concealed = [...pr(B, 2), ...pr(B, 3), ...pr(B, 4), ...pr(B, 5), ...pr(B, 6), ...Wp('east'), ...Dp('red')];
    const r = score({ concealed, winningTile: concealed[0]! });
    expect(r.specialHand).toBe('Clean Pairs');
    expect(r.total).toBe(500);
  });

  it('Wriggly Snake (doubled suited tile) scores 500', () => {
    const concealed = [B(1), B(2), B(3), B(4), B(5), B(5), B(6), B(7), B(8), B(9),
      W('east'), W('south'), W('west'), W('north')];
    const r = score({ concealed, winningTile: concealed[0]! });
    expect(r.specialHand).toBe('Wriggly Snake');
    expect(r.total).toBe(500);
  });

  it('Wriggly Snake with a doubled WIND scores 500', () => {
    // exact 1-9 run + four winds with East doubled (14 tiles).
    const concealed = [B(1), B(2), B(3), B(4), B(5), B(6), B(7), B(8), B(9),
      W('east'), W('east'), W('south'), W('west'), W('north')];
    const r = score({ concealed, winningTile: concealed[0]! });
    expect(r.specialHand).toBe('Wriggly Snake');
    expect(r.total).toBe(500);
  });

  it('Unique Wonder scores 1000 (was the double limit, 2000, until 2026-12-17)', () => {
    const concealed = [B(1), B(9), C(1), C(9), O(1), O(9), W('east'), W('south'), W('west'),
      W('north'), D('red'), D('green'), D('white'), B(1)];
    const r = score({ concealed, winningTile: concealed[0]! });
    expect(r.specialHand).toBe('Unique Wonder');
    expect(r.total).toBe(1000);
  });

  it('Gates of Heaven (Nine Chances) is reported and scores the limit', () => {
    const concealed = [B(1), B(1), B(1), B(2), B(3), B(4), B(5), B(6), B(7), B(8), B(9), B(9), B(9), B(5)];
    const r = score({ concealed, winningTile: concealed[13]! });
    expect(r.specialHand).toBe('Gates of Heaven (Nine Chances)');
    expect(r.total).toBe(1000);
  });

  it('Windy Dragons (two dragon pungs + four wind pairs)', () => {
    const concealed = [...D3('red'), ...D3('green'), ...Wp('east'), ...Wp('south'), ...Wp('west'), ...Wp('north')];
    const r = score({ concealed, winningTile: concealed[0]! });
    expect(r.specialHand).toBe('Windy Dragons');
    expect(r.total).toBe(1000);
  });

  it('Dragonfly (one of each dragon + a pung in each suit + a pair)', () => {
    const concealed = [D('red'), D('green'), D('white'), ...x3(B, 2), ...x3(C, 5), ...x3(O, 8), ...pr(O, 3)];
    const r = score({ concealed, winningTile: concealed[0]! });
    expect(r.specialHand).toBe('Dragonfly');
    expect(r.total).toBe(500);
  });

  it('Imperial Jade (all green pungs + pair) is labelled Imperial Jade', () => {
    const concealed = [...x3(B, 2), ...x3(B, 3), ...x3(B, 6), ...D3('green'), ...pr(B, 8)];
    const r = score({ concealed, winningTile: concealed[0]! });
    expect(r.specialHand).toBe('Imperial Jade');
    expect(r.total).toBe(1000);
  });

  it('Knitting is gated by the config flag', () => {
    const knit = [B(1), B(2), B(3), B(4), B(5), B(6), B(7), C(1), C(2), C(3), C(4), C(5), C(6), C(7)];
    const off = score({ concealed: knit, winningTile: knit[0]! });
    expect(off.specialHand).toBeNull();
    const on = score({ concealed: knit, winningTile: knit[0]!, gameConfig: { ...DEFAULT_CONFIG, knittingEnabled: true } });
    expect(on.specialHand).toBe('Knitting');
    // Half-limit, per the 2026-06-17 reclassification (DECISIONS.md / MJrules.md).
    expect(on.total).toBe(500);
  });

  it('Three Great Scholars fires even when the 4th meld is a chow', () => {
    // Three dragon pungs + one chow + pair
    const concealed = [...D3('red'), ...D3('green'), ...D3('white'), B(1), B(2), B(3), ...pr(B, 5)];
    const r = score({ concealed, winningTile: concealed[0]! });
    expect(r.specialHand).toBe('Three Great Scholars');
    expect(r.total).toBe(1000);
  });
});

// ─── New & changed special hands ──────────────────────────────────────────
describe('rule-change special hands', () => {
  it('Mixed Pungs fires for a fully-concealed no-chow hand', () => {
    const concealed = [...x3(B, 2), ...x3(C, 3), ...x3(O, 4), ...x3(B, 6), ...pr(C, 7)];
    const r = score({ concealed, winningTile: concealed[0]! });
    expect(r.specialHand).toBe('Mixed Pungs');
    expect(r.total).toBe(1000);
  });

  it('Mixed Pungs does NOT fire when a pung is claimed (not fully self-drawn)', () => {
    const declared = [dm('pung', x3(B, 2))];
    const concealed = [...x3(C, 3), ...x3(O, 4), ...x3(B, 6), ...pr(C, 7)];
    const r = score({
      declaredMelds: declared, concealed, winningTile: concealed[0]!,
      wonByDiscard: true, winContext: { source: 'discard' },
    });
    expect(r.specialHand).toBeNull();
  });

  it('Buried Treasure (500, a floor): concealed clean single-suit hand WITH a chow pays its ordinary score when higher', () => {
    // pung B2 + chow B4B5B6 + pung B7 + pung B8 + pair B9 = 14, one suit, no honours, no kong.
    const concealed = [...x3(B, 2), B(4), B(5), B(6), ...x3(B, 7), ...x3(B, 8), ...pr(B, 9)];
    const r = score({ concealed, winningTile: concealed[0]! });
    // Buried Treasure now pays 500, a floor: this hand's ordinary score is higher, so that is what it pays
    // (a special only takes the label when its fixed score is at least the ordinary total).
    expect(r.specialHand).toBeNull();
    expect(r.total).toBeGreaterThan(500);
  });

  it('Buried Treasure allows Winds and Dragons with the one suit', () => {
    const tiles = [...x3(B, 2), B(4), B(5), B(6), ...x3(B, 7), ...D3('red'), ...Dp('green')];
    const r = score({ concealed: tiles, winningTile: tiles[0]! });
    expect(r.specialHand).toBe('Buried Treasure');
  });

  it('Buried Treasure NOT awarded across two suits', () => {
    const tiles = [...x3(B, 2), B(4), B(5), B(6), ...x3(C, 7), ...D3('red'), ...Dp('green')];
    const r = score({ concealed: tiles, winningTile: tiles[0]! });
    expect(r.specialHand).not.toBe('Buried Treasure');
  });

  it('Buried Treasure NOT awarded when the hand has a kong', () => {
    const declared = [dm('concealed_kong', [B(2), B(2), B(2), B(2)])];
    const concealed = [B(4), B(5), B(6), ...x3(B, 7), ...x3(B, 8), ...pr(B, 9)];
    const r = score({ declaredMelds: declared, concealed, winningTile: concealed[0]! });
    expect(r.specialHand).not.toBe('Buried Treasure');
  });

  it('Imperial Jade allows a green chow + Green Dragon pung + green bamboo pair', () => {
    // chow B2B3B4 + chow B2B3B4 + pung B6 + Green Dragon pung + green bamboo pair B8.
    const concealed = [B(2), B(3), B(4), B(2), B(3), B(4), ...x3(B, 6), ...D3('green'), ...pr(B, 8)];
    const r = score({ concealed, winningTile: concealed[0]! });
    expect(r.specialHand).toBe('Imperial Jade');
    expect(r.total).toBe(1000);
  });

  it('Three Great Scholars allows a pair from a different suit or of winds', () => {
    for (const pair of [pr(C, 5), [W('east'), W('east')]]) {
      const concealed = [...D3('red'), ...D3('green'), ...D3('white'), B(1), B(2), B(3), ...pair];
      const r = score({ concealed, winningTile: concealed[0]! });
      expect(r.specialHand).toBe('Three Great Scholars');
    }
  });

  it('Chinese Odds (one suit, all odd values, pungs + pair)', () => {
    const concealed = [...x3(B, 1), ...x3(B, 3), ...x3(B, 5), ...x3(B, 7), ...pr(B, 9)];
    const r = score({ concealed, winningTile: concealed[0]! });
    expect(r.specialHand).toBe('Chinese Odds');
    expect(r.total).toBe(1000);
  });

  it('All Winds and Dragons (pure honours pungs + pair) is a limit hand', () => {
    const tiles = [...D3('red'), ...D3('green'), ...D3('white'), W('east'), W('east'), W('east'), ...Wp('south')];
    const r = score({ concealed: tiles, winningTile: tiles[0]! });
    expect(r.specialHand).toBe('All Winds and Dragons');
    expect(r.total).toBe(1000);
  });

  it('All Honours ×3 doubling for a mixed terminals+honours pung hand (not a special)', () => {
    // A claimed pung means the hand is NOT fully self-drawn, so Mixed Pungs cannot fire,
    // but the All Honours ×3 doubling (winner-only) still applies.
    const declared = [dm('pung', x3(B, 1))];
    const concealed = [...x3(B, 9), ...x3(C, 1), ...D3('red'), ...Wp('south')];
    const r = score({
      declaredMelds: declared, concealed, winningTile: concealed[0]!,
      wonByDiscard: true, winContext: { source: 'discard' },
    });
    expect(r.specialHand).toBeNull();
    expect(r.doublingLines.some(l => l.label === 'all honours')).toBe(true);
  });

  it('Run, Pung and Pair (single suit run + pung + pair)', () => {
    // 1..9 run + extra B5 (pung of 5) + pair B3.
    const concealed = [B(1), B(2), B(3), B(4), B(5), B(6), B(7), B(8), B(9), B(5), B(5), B(3), B(3), B(3)];
    const r = score({ concealed, winningTile: concealed[0]! });
    expect(r.specialHand).toBe('Run, Pung and Pair');
    expect(r.total).toBe(1000);
  });

  it("Sparrow's Sanctuary is labelled Sparrow's, not Heavenly Twins", () => {
    const concealed = [B(1), B(1), B(1), B(1), ...pr(B, 2), ...pr(B, 3), ...pr(B, 4), ...pr(B, 6), ...pr(B, 8)];
    const r = score({ concealed, winningTile: concealed[0]! });
    expect(r.specialHand).toBe("Sparrow's Sanctuary");
    expect(r.total).toBe(1000);
  });

  it('Gates of Heaven rejects a 1/9 completing tile (extra 1 makes a kong shape)', () => {
    // 1111 234 5678 999  -> v[1]=4 -> not Nine Gates under the 2-8 completion rule.
    const concealed = [B(1), B(1), B(1), B(1), B(2), B(3), B(4), B(5), B(6), B(7), B(8), B(9), B(9), B(9)];
    const r = score({ concealed, winningTile: concealed[0]! });
    expect(r.specialHand).not.toBe('Gates of Heaven (Nine Chances)');
  });
});


// ─── Non-winner round-wind scoring (Todo C, 2026-07-02) ─────────────────────

describe('scoreExposedMelds — wind of the round', () => {
  it('declared pung of the prevailing wind earns a doubling for a non-winner', () => {
    const melds = [dm('pung', [W('east'), W('east'), W('east')])];
    const r = scoreExposedMelds(melds, [], undefined, 'south' as Wind, [], 'east' as Wind);
    expect(r.doublingLines.some(l => l.label === 'pung/kong of the wind of the round' && l.doublings === 1)).toBe(true);
    expect(r.basePoints).toBe(4); // exposed major pung
    expect(r.total).toBe(8);
  });

  it('stacks own-wind and round-wind doublings when the winds match', () => {
    const melds = [dm('pung', [W('east'), W('east'), W('east')])];
    const r = scoreExposedMelds(melds, [], undefined, 'east' as Wind, [], 'east' as Wind);
    expect(r.doublings).toBe(2);
    expect(r.total).toBe(16);
  });

  it('concealed pair of the prevailing wind scores the 2-point pair', () => {
    const r = scoreExposedMelds([], [], undefined, 'south' as Wind, [W('east'), W('east')], 'east' as Wind);
    expect(r.basePoints).toBe(2);
    expect(r.lines.some(l => l.label === 'pair of winds')).toBe(true);
  });

  it('no round-wind effects when prevailingWind is omitted (backward compatible)', () => {
    const melds = [dm('pung', [W('east'), W('east'), W('east')])];
    const r = scoreExposedMelds(melds, [], undefined, 'south' as Wind, []);
    expect(r.doublings).toBe(0);
    expect(r.total).toBe(4);
  });
});

// ─── Non-winner bonus-tile folding (Adam, 2026-07-10) ────────────────────────

describe('scoreExposedMelds — flower/season points fold into base like a pung', () => {
  it('a bonus tile alone gives a non-winner points, even with no other scoring element', () => {
    const r = scoreExposedMelds([], [FL('plum')], undefined, 'south' as Wind, []);
    expect(r.basePoints).toBe(4);
    expect(r.lines.some(l => l.label === 'flower')).toBe(true);
    expect(r.total).toBe(4);
  });

  it('gives a non-winner no clean-hand or purity doubling', () => {
    const melds = [dm('pung', x3(B, 5))]; // exposed minor pung, one suit, no honours
    const r = scoreExposedMelds(melds, [FL('plum'), SE('spring')], undefined, 'south' as Wind, []);
    // base: exposed pung 2 + flower 4 + season 4 = 10; winner-only doublings do not apply.
    expect(r.doublings).toBe(0);
    expect(r.total).toBe(10);
  });

  it('gives a non-winner no clean-hand doubling for one suit with honours', () => {
    const concealed = [B(1), B(2), B(3), W('east')];
    const r = scoreExposedMelds([], [FL('plum'), SE('spring')], undefined, 'south' as Wind, concealed);
    expect(r.doublings).toBe(0);
    expect(r.total).toBe(8);
  });

  it('doubles bonus points along with a non-winner\'s honour pung', () => {
    const r = scoreExposedMelds([], [FL('plum')], undefined, 'south' as Wind, [W('south'), W('south'), W('south')]);
    // base: concealed major pung 8 + flower 4 = 12; own-wind doubling 1.
    expect(r.total).toBe(24);
  });

  it('still applies the complete-set bouquet doubling on top of the folded-in points', () => {
    const bonus = [FL('plum'), FL('orchid'), FL('chrysanthemum'), FL('bamboo')];
    const r = scoreExposedMelds([], bonus, undefined, 'south' as Wind, []);
    // base: 4 flowers × 4 = 16; doublings: bouquet (flowers) 3.
    expect(r.basePoints).toBe(16);
    expect(r.doublingLines.some(l => l.label === 'bouquet (flowers)')).toBe(true);
    expect(r.total).toBe(128); // 16 × 8
  });
});

// ─── Winning hand groups, for display ────────────────────────────────────────

describe('scoreWinningHand — groups', () => {
  const concealed = [...x3(O, 8), ...x3(B, 9), B(7), B(7)];
  const declaredMelds = [dm('pung', x3(B, 8)), dm('pung', x3(C, 3))];
  const shape = (r: ReturnType<typeof score>) => r.groups.map(g => `${g.kind}:${g.concealed ? 'c' : 'e'}`);

  it('splits the hand into the scored sets, pair last, exposing a pung won by discard', () => {
    const r = score({ concealed, declaredMelds, winningTile: concealed[0]!, wonByDiscard: true });
    expect(shape(r).slice(0, 2)).toEqual(['pung:e', 'pung:e']);
    expect(shape(r).slice(2, 4).sort()).toEqual(['pung:c', 'pung:e']);
    expect(shape(r)[4]).toBe('pair:c');
  });

  it('keeps that pung concealed when the winning tile was self-drawn', () => {
    const r = score({ concealed, declaredMelds, winningTile: concealed[0]! });
    expect(shape(r)).toEqual(['pung:e', 'pung:e', 'pung:c', 'pung:c', 'pair:c']);
  });
});

describe('scoreExposedMelds — groups', () => {
  it('lists declared melds, then concealed sets and scoring pairs, then loose tiles', () => {
    const concealed = [B(1), ...D3('red'), ...Wp('south'), B(4), C(7), C(7)];
    const r = scoreExposedMelds([dm('chow', [O(1), O(2), O(3)])], [], undefined, 'south' as Wind, concealed);
    expect(r.groups.map(g => g.kind)).toEqual(['chow', 'pung', 'pair', 'loose']);
    expect(r.groups[3]!.tiles).toHaveLength(4); // B1, B4 and the non-scoring pair of C7
  });
});


// ─── Circumstance hands ───────────────────────────────────────────────────
describe('circumstance hands', () => {
  // An ordinary winning hand ending in a pair of 1 Circles.
  const concealed = [...x3(B, 2), ...x3(B, 7), B(4), B(5), B(6), ...x3(C, 3), O(1), O(1)];
  const moonTile = concealed[12]!;
  const lastTile = { source: 'self-draw-wall', isLastWallTile: true } as WinContext;

  it("scores Heaven's Grace and Earth's Grace at the limit", () => {
    const heaven = score({ concealed, winningTile: moonTile, openingHand: true });
    expect([heaven.specialHand, heaven.total]).toEqual(["Heaven's Grace", 1000]);
    const earth = score({ concealed, winningTile: moonTile, firstDiscard: true, wonByDiscard: true });
    expect([earth.specialHand, earth.total]).toEqual(["Earth's Grace", 1000]);
  });

  it('scores the Moon when the self-drawn last tile is the 1 of Circles', () => {
    const r = score({ concealed, winningTile: moonTile, winContext: lastTile });
    expect([r.specialHand, r.total]).toEqual(['Moon from the Bottom of the Sea', 1000]);
  });

  it('does not score the Moon for another tile, a discard, or a replacement draw', () => {
    expect(score({ concealed, winningTile: concealed[0]!, winContext: lastTile }).specialHand).toBeNull();
    expect(score({ concealed, winningTile: moonTile, wonByDiscard: true, lastDiscard: true }).specialHand).toBeNull();
    const loose = { source: 'dead-wall-replacement', isLastWallTile: true } as WinContext;
    expect(score({ concealed, winningTile: moonTile, winContext: loose }).specialHand).toBeNull();
  });
});

describe('score line labels', () => {
  it('marks pungs of 1s and 9s as honours, but not simples', () => {
    const melds = [dm('pung', [B(1), B(1), B(1)]), dm('pung', [B(5), B(5), B(5)]), dm('pung', [O(9), O(9), O(9)])];
    const r = scoreExposedMelds(melds, [], undefined, 'south' as Wind, []);
    expect(r.lines.map(l => l.label)).toEqual([
      'exposed pung of bamboo, honours',
      'exposed pung of bamboo',
      'exposed pung of circles, honours',
    ]);
  });
});
