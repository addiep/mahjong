/**
 * Live-tile estimates (offence-ceiling experiment, 2026-12-18). Not used by the live AI.
 *
 * "Live" = copies of a tile kind still to come from the wall. Three ways to estimate it:
 *   public -- every copy the seat cannot see counts as live (what a plain counter knows)
 *   model  -- unseen copies split between the wall and each opponent's hand, with an opponent
 *             holding more of a suit they look to be collecting (ratios from the calibration check)
 *   oracle -- the real wall contents (cheating: a ceiling for what any model could give)
 */
import { GameState, SeatIndex } from '../game-state.js';
import { isSuited, isHonour } from '../tiles.js';
import { inferTable, TableInference } from '../inference.js';
import { buildScanContext } from './targets.js';
import { indexKey, tileIndex, TILE_INDEX_COUNT } from './shanten.js';

export type LiveMode = 'public' | 'model' | 'oracle';

/** Actual / chance copies held by an opponent, by the read of that tile's suit (calibration 2026-12-18). */
const RATIO: Record<string, number> = { none: 0.73, low: 1.66, medium: 1.0, high: 2.1 };

export function liveCounts(state: GameState, seat: SeatIndex, mode: LiveMode, table?: TableInference): number[] {
  const out = new Array<number>(TILE_INDEX_COUNT).fill(0);
  if (mode === 'oracle') {
    for (const t of [...state.wall.live, ...state.wall.dead]) if (isSuited(t) || isHonour(t)) out[tileIndex(t)]! += 1;
    return out;
  }
  const ctx = buildScanContext(state, seat);
  if (mode === 'public') {
    for (let i = 0; i < TILE_INDEX_COUNT; i++) out[i] = ctx.copiesLeft(indexKey(i));
    return out;
  }
  const inf = table ?? inferTable(state);
  const opps = state.players.filter(p => p.seat !== seat);
  const wall = state.wall.live.length + state.wall.dead.length;
  for (let i = 0; i < TILE_INDEX_COUNT; i++) {
    const u = ctx.copiesLeft(indexKey(i));
    if (u <= 0) continue;
    const suit = i < 27 ? (['bamboo', 'characters', 'circles'] as const)[Math.floor(i / 9)]! : 'honours';
    let heldWeight = 0;
    for (const o of opps) {
      const g = inf.players.find(p => p.seat === o.seat)?.topGuesses.find(x => x.kind === suit);
      heldWeight += o.concealed.length * (RATIO[g ? g.confidence : 'none'] ?? 1);
    }
    out[i] = u * wall / (wall + heldWeight);
  }
  return out;
}
