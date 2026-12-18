/**
 * Expert AI holdings model (2026-12-18). Public information only.
 *
 * For every tile kind the seat cannot see, split the unseen copies between the wall and each
 * opponent's concealed hand. An opponent's share is weighted by hand size and by how strongly
 * they look to be collecting that tile's suit (ratios from calibration-check, 4,000 hands:
 * none 0.73, low 1.66, high 2.1 times a uniform spread). An opponent who has already thrown that
 * kind is weighted down (`discardedFactor`).
 *
 * Output: expected copies held, per opponent per tile kind. From that, the chance an opponent can
 * claim a discard: pung (holds two of that kind) or, for the seat to the discarder's right, a chow.
 */
import { GameState, SeatIndex } from '../game-state.js';
import { Tile, tileKey } from '../tiles.js';
import { inferTable, TableInference } from '../inference.js';
import { buildScanContext } from './targets.js';
import { indexKey, tileIndex, TILE_INDEX_COUNT } from './shanten.js';

const RATIO: Record<string, number> = { none: 0.73, low: 1.66, medium: 1.0, high: 2.1 };

export interface HoldingsModel {
  /** Expected copies in the wall, per tile index. */
  wall: number[];
  /** Expected copies in each opponent's concealed hand, per tile index, keyed by seat. */
  held: Map<SeatIndex, number[]>;
}

export function holdingsModel(state: GameState, seat: SeatIndex, table?: TableInference, discardedFactor = 0.4): HoldingsModel {
  const inf = table ?? inferTable(state);
  const ctx = buildScanContext(state, seat);
  const opps = state.players.filter(p => p.seat !== seat);
  const wallN = state.wall.live.length + state.wall.dead.length;
  const log = state.discardLog ?? [];
  const thrown = new Map<SeatIndex, Set<string>>();
  for (const o of opps) thrown.set(o.seat, new Set());
  for (const e of log) thrown.get(e.seat)?.add(tileKey(e.tile) as string);

  const wall = new Array<number>(TILE_INDEX_COUNT).fill(0);
  const held = new Map<SeatIndex, number[]>();
  for (const o of opps) held.set(o.seat, new Array<number>(TILE_INDEX_COUNT).fill(0));

  for (let i = 0; i < TILE_INDEX_COUNT; i++) {
    const u = ctx.copiesLeft(indexKey(i));
    if (u <= 0) continue;
    const suit = i < 27 ? (['bamboo', 'characters', 'circles'] as const)[Math.floor(i / 9)]! : 'honours';
    const key = indexKey(i) as string;
    const weights: [SeatIndex, number][] = [];
    let total = wallN;
    for (const o of opps) {
      const g = inf.players.find(p => p.seat === o.seat)?.topGuesses.find(x => x.kind === suit);
      let w = o.concealed.length * (RATIO[g ? g.confidence : 'none'] ?? 1);
      if (thrown.get(o.seat)!.has(key)) w *= discardedFactor;
      weights.push([o.seat, w]);
      total += w;
    }
    wall[i] = u * wallN / total;
    for (const [s, w] of weights) held.get(s)![i] = u * w / total;
  }
  return { wall, held };
}

/** P(at least k of a kind) for a Poisson count with mean lambda (k = 1 or 2). */
function atLeast(lambda: number, k: 1 | 2): number {
  const e = Math.exp(-lambda);
  return k === 1 ? 1 - e : 1 - e * (1 + lambda);
}

/**
 * Chance opponent `opp` can claim a discard of tile index `i`: a pung (holds two) from any seat, or a
 * chow (holds both neighbours of a run through it) if `canChow`. Returns a value in 0..1.
 */
export function claimChance(m: HoldingsModel, opp: SeatIndex, i: number, canChow: boolean): number {
  const h = m.held.get(opp);
  if (!h) return 0;
  const pung = atLeast(h[i] ?? 0, 2);
  if (!canChow || i >= 27) return pung;
  const off = i % 9;
  const has = (d: number): number => { const j = off + d; return j < 0 || j > 8 ? 0 : atLeast(h[i + d] ?? 0, 1); };
  const chow = 1 - (1 - has(-2) * has(-1)) * (1 - has(-1) * has(1)) * (1 - has(1) * has(2));
  return 1 - (1 - pung) * (1 - chow);
}

export function tileIdx(t: Tile): number { return tileIndex(t); }
