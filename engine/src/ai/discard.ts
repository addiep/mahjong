/**
 * Module 4.3 -- AI Action Selection: Discard
 *
 * Given a HandPlan, score every concealed tile by how much it helps the plan
 * and discard the least useful one.
 *
 * Ordering rule (Adam, 2026-06-19): clean the hand FIRST. In clean mode the
 * off-suit suited tiles are shed before guest (non-seat) winds -- you commit to
 * your suit, then ditch the winds. Among off-suit tiles, tiles forming pairs or
 * genuine run shapes are held longer than isolated tiles; within each shape tier
 * the weakest suit by count goes first (a 2-tile suit before a 4-tile one).
 * Committed triplets (3+ of the same tile) are excluded from run-partner
 * detection so a tile adjacent only to a pung/kong is not falsely ranked as
 * part of a chow shape. Guest winds are shed after all off-suit suited tiles in
 * clean mode. In DIRTY mode there is no off-suit to clean, so guest winds are
 * the first to go. Dragons and the AI's own seat wind are always kept (both
 * double on a pung).
 *
 * Defensive overlay (Todo D, 2026-07-02): `chooseDiscardTile` adds a danger
 * penalty on top of the plain `keepValue` score, using the inference engine
 * (Module 5.2) to read what opponents look like they are collecting. See
 * `defensivePenalty` below for the full design; `keepValue` itself stays a
 * pure hand-only function (unit-tested and used standalone elsewhere) and is
 * untouched by this overlay.
 *
 * Dependencies: tiles.ts, game-state.ts, assessment.ts, inference.ts. No UI,
 * no side effects.
 */

import {
  Tile, TileId, SuitedTile,
  isSuited, isWind, isDragon, isHonour, isTerminal, tileKey,
} from '../tiles.js';
import { GameState, SeatIndex, DiscardLogEntry } from '../game-state.js';
import { HandPlan } from './assessment.js';
import { activeTuning, activeKeep } from './tuning.js';
import { inferTable, Confidence, Closeness, TableInference } from '../inference.js';
import { liveCounts } from './live-tiles.js';
import { holdingsModel, claimChance, HoldingsModel } from './holdings.js';
import { standardUsable, countVector, suitBase, TILE_INDEX_COUNT, tileIndex } from './shanten.js';

// --- Keep-values (higher = more useful = keep; lowest is discarded) -----
//
// Off-suit suited tiles (clean mode only -- in dirty mode all suited tiles are
// in-plan so these values are never reached for suited tiles):
//   offSuitLone    -- 1 tile of this suit held: scraps, shed immediately
//   offSuitWeak    -- 2 tiles, no pair, no run: a thin holding
//   offSuitStrong  -- 3+ tiles, no pair, no run: a developed suit, but not shaped
//   offSuitRun     -- tile with a genuine adjacent/gap-2 run partner in its suit
//   offSuitPair    -- tile held in pairs (c >= 2): worth keeping for a declared meld
//
// Guest winds come after ALL off-suit suited tiles in clean mode.
// In-plan tiles come last (highest keep values).
// Default keep-values live in tuning.ts (DEFAULT_KEEP); tunable per controller.

// --- Special-hand keep-value override (Module 4.6) -----
//
// When the plan carries a committed special target, its keep set (one entry
// per copy needed) overrides the normal keep-values entirely: needed copies
// rank far above everything (SPECIAL_KEEP), spare copies of a needed kind
// rank above the ordinary junk ordering (SPECIAL_SPARE) so genuine offenders
// are shed first, and tiles the target does not use fall through to the
// normal ordering (all of which sits below SPECIAL_SPARE).
const SPECIAL_KEEP  = 100;
const SPECIAL_SPARE = 50;

function countByKey(tiles: readonly Tile[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of tiles) {
    const k = tileKey(t) as string;
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

/**
 * Per-suit value-presence set for detecting run (chow) shapes.
 * Excludes values where count >= 3 so that a tile adjacent only to a committed
 * triplet (pung / kong) is not treated as having a genuine chow partner.
 */
function runValueSet(
  tiles: readonly Tile[],
  suit: string,
  counts: Map<string, number>,
): Set<number> {
  const s = new Set<number>();
  for (const t of tiles) {
    if (isSuited(t) && (t as SuitedTile).suit === suit) {
      if ((counts.get(tileKey(t) as string) ?? 0) < 3) {
        s.add((t as SuitedTile).value);
      }
    }
  }
  return s;
}

/** How useful is this tile to the plan? Higher = keep. */
export function keepValue(tile: Tile, plan: HandPlan, concealed: readonly Tile[]): number {
  const K = activeKeep();
  const counts = countByKey(concealed);
  const c = counts.get(tileKey(tile) as string) ?? 0;

  if (plan.special) {
    const key = tileKey(tile);
    let needed = 0;
    for (const k of plan.special.keep) if (k === key) needed += 1;
    if (needed > 0) return c <= needed ? SPECIAL_KEEP : SPECIAL_SPARE;
    // Not part of the target: fall through to the normal ordering (junk first).
  }

  if (isDragon(tile)) return c >= 3 ? K.honourTriplet : c >= 2 ? K.dragonPair : K.dragon;

  if (isWind(tile)) {
    if (c >= 3) return K.honourTriplet;
    const TW = activeTuning();
    if (plan.roundWind && tile.wind === plan.roundWind && tile.wind !== plan.seatWind) {
      if (c >= 2 && TW.roundWindPair !== undefined) return TW.roundWindPair;
      if (c === 1 && TW.roundWindLone !== undefined) return TW.roundWindLone;
    }
    if (tile.wind === plan.seatWind) return c >= 2 ? K.ownWindPair : K.ownWind;
    // Guest (non-seat) wind: ordering depends on whether we are cleaning a suit.
    if (plan.mode === 'dirty') return c >= 2 ? K.guestWindDirtyPair : K.guestWindDirty;
    return c >= 2 ? K.guestWindCleanPair : K.guestWindClean;
  }

  if (isSuited(tile)) {
    const st = tile as SuitedTile;
    const inPlan = plan.mode === 'dirty' || st.suit === plan.targetSuit;

    if (!inPlan) {
      // Off-suit in clean mode.
      // 1. A pair (or better) is worth holding -- it can become a declared pung.
      if (c >= 2) return K.offSuitPair;
      // 2. A genuine run shape is worth holding -- exclude triplet values so a
      //    tile adjacent only to a committed pung is not falsely counted.
      const vs = runValueSet(concealed, st.suit, counts);
      const hasOffRun =
        vs.has(st.value - 1) || vs.has(st.value + 1) ||
        vs.has(st.value - 2) || vs.has(st.value + 2);
      if (hasOffRun) return K.offSuitRun;
      // 3. Fallback: rank by how many tiles of this suit we hold.
      //    Shed the weakest (fewest tiles) suit first.
      const suitCount = concealed.filter(
        t => isSuited(t) && (t as SuitedTile).suit === st.suit,
      ).length;
      if (suitCount <= 1) return K.offSuitLone;
      if (suitCount === 2) return K.offSuitWeak;
      return K.offSuitStrong;
    }

    if (c >= 3) return K.inTriplet;
    if (c === 2) return K.inPair;
    // Exclude committed triplets from run detection (bug 3 fix).
    const vs = runValueSet(concealed, st.suit, counts);
    const hasRun =
      vs.has(st.value - 1) || vs.has(st.value + 1) ||
      vs.has(st.value - 2) || vs.has(st.value + 2);
    if (hasRun) return K.inRun;
    return isTerminal(tile) ? K.inTerminal : K.inIsolated;
  }

  return K.inIsolated; // bonus tiles never sit in `concealed`; defensive default
}

// --- Defensive overlay (Todo D) -----
//
// `defensivePenalty` reads the inference engine (Module 5.2) and returns a
// bonus added on top of `keepValue`, so a dangerous tile is held a little
// longer and a safer, similarly-useless tile is thrown first instead. It is
// deliberately modest relative to the KEEP scale (max ~5, vs a 1-15 spread
// across many tiers) so it reorders *among* comparably useless tiles rather
// than overriding real hand-building decisions (e.g. it will never outweigh
// keeping a dragon pair to protect a merely-plausible suit read).
//
// Design (2026-07-02, worked through with Adam):
//   1. Per-opponent risk for the tile's kind: how strongly does the inference
//      engine's top-guess for that opponent match this tile (suit-vs-suit, or
//      "honours" for winds/dragons), weighted by the guess's confidence. An
//      un-matched honour still carries a small baseline risk (anyone might be
//      sitting on a pair, not just a player read as "going for honours").
//   2. Seat-relative claim eligibility: a chow can only be claimed by the seat
//      immediately to the discarder's right, so suit-match risk from any other
//      seat is scaled down to roughly its pung/kong share only. Honour risk
//      (pung/kong/pair) applies from every seat equally.
//   3. Per-opponent "already discarded this kind" check: if a specific
//      opponent has themselves thrown this exact tile kind, they evidently do
//      not want it -- risk from that opponent for that tile drops to zero,
//      independent of their general closeness read. This is the direct,
//      tile-level version of "are they holding onto or chucking out winds and
//      dragons" (and works the same way for suits).
//   4. Closeness scaling: the per-opponent risk is scaled by how close that
//      opponent looks to a win (Module 5.2's `closeness.level`, plus a bump
//      for fishing tempo). A "none"/"building" read contributes ~nothing; a
//      "ready" read contributes the full weight.
//   5. Global lateness scaling: independent of any one opponent's exposed
//      melds (which only reflect the *claimed* portion of their hand -- a
//      fully concealed player can be one tile from winning with no melds at
//      all), the whole danger score is scaled by how deep into the wall the
//      hand is (`turnsLeft = wall.live.length / playerCount`, the same figure
//      Module 4.6's special-hand EV already uses). Early on, even a confident
//      read is worth little; late, it is worth its full weight. This is a
//      deliberate hedge against the meld-count blind spot in (4).
//   6. Zeroed entirely for anything already in the inference engine's
//      `safeToDiscard` ('safe' certainty) or `outOfPlay` lists.
//
// The final score is the WORST case across opponents (max, not sum), so a
// tile is not penalised just because several opponents carry weak, unrelated
// reads -- only the single most dangerous opponent matters.

const CONFIDENCE_WEIGHT: Record<Confidence, number> = { low: 0.3, medium: 0.6, high: 1 };
const CLOSENESS_WEIGHT: Record<Closeness['level'], number> = {
  none: 0, building: 0.15, near: 0.6, ready: 1,
};

/** Baseline risk for a live, unmatched honour: anyone could be sitting on a pair. */

/** A non-chow-eligible seat can still pung/kong; that is a fraction of full suit risk. */


/**
 * Turns-left figure below which the hand counts as "late" (mirrors Module 4.6's
 * EV gate). Exported: claims.ts (Todo I) reuses the same figure for its
 * kong-vs-pung-and-hold-back lateness split, rather than inventing a new one.
 */
export const EARLY_GAME_TURNS = 12; // default; the live value is activeTuning().earlyGameTurns
/** Global scale never drops all the way to zero -- a fishing opponent is never fully ignored. */


/** Comparable to one KEEP tier -- enough to reorder junk, not override real hand value. */


function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Public threat signal (2026-12-19, see SIMULATION-FINDINGS.md): in their last two discards the
 * player threw a suit they had not thrown in any earlier discard, after at least five earlier ones.
 */
export function newSuitSignal(log: readonly DiscardLogEntry[], seat: SeatIndex): boolean {
  const mine = log.filter(e => e.seat === seat);
  if (mine.length < 7) return false;
  const before = new Set<string>();
  for (const e of mine.slice(0, -2)) if (isSuited(e.tile)) before.add((e.tile as SuitedTile).suit);
  return mine.slice(-2).some(e => isSuited(e.tile) && !before.has((e.tile as SuitedTile).suit));
}

/**
 * How worried should `seat` be about discarding `tile`, worst case across
 * opponents?
 *
 * `table` is an optional pre-computed `inferTable(state)` result. Perf note
 * (external codebase review finding 13, 2026-07-09): `chooseDiscardTile`
 * below calls this once per candidate tile in the hand, and inference does
 * not change mid-decision, so it computes the table once and passes it
 * through here instead of every call re-running the full opponent-modelling
 * scan. Callers that don't have one handy (tests, other call sites) can omit
 * it and this falls back to computing its own, exactly as before.
 */
export function defensivePenalty(
  state: GameState, seat: SeatIndex, tile: Tile, table?: TableInference, holdings?: HoldingsModel,
): number {
  if (!isSuited(tile) && !isHonour(tile)) return 0; // bonus tiles: never a claim risk

  const inferred = table ?? inferTable(state);
  const T = activeTuning();
  const key      = tileKey(tile);
  if (inferred.safeToDiscard.some(s => s.key === key && s.certainty === 'safe')) return 0;
  if (inferred.outOfPlay.some(o => o.key === key)) return 0;

  const log = state.discardLog ?? [];
  const { playerCount } = state.config;
  const nextSeat = ((seat + 1) % playerCount) as SeatIndex;
  const turnsLeft = Math.floor(state.wall.live.length / playerCount);
  const globalScale = clamp(1 - turnsLeft / T.earlyGameTurns, T.minGlobalScale, 1);

  let worst = 0;
  for (const opp of inferred.players) {
    if (opp.seat === seat) continue;

    // This opponent has already thrown this exact kind: they don't want it.
    const alreadyDiscarded = log.some(e => e.seat === opp.seat && tileKey(e.tile) === key);
    if (alreadyDiscarded) continue;

    let riskWeight: number;
    if (T.holdDefence && holdings) {
      // Expert: chance this opponent holds what it takes to claim the tile, from the holdings model.
      riskWeight = Math.min(1, T.holdDefence * claimChance(holdings, opp.seat, tileIndex(tile), opp.seat === nextSeat));
    } else if (isHonour(tile)) {
      const honourGuess = opp.topGuesses.find(g => g.kind === 'honours');
      riskWeight = honourGuess
        ? Math.max(T.baseHonourRisk, CONFIDENCE_WEIGHT[honourGuess.confidence])
        : T.baseHonourRisk;
    } else {
      const suit = (tile as SuitedTile).suit;
      const guess = opp.topGuesses.find(g => g.kind === suit);
      const suitRisk = guess ? CONFIDENCE_WEIGHT[guess.confidence] : 0;
      const isNextSeat = opp.seat === nextSeat;
      riskWeight = isNextSeat ? suitRisk : suitRisk * T.pungOnlyShare;
    }
    if (riskWeight <= 0) continue;

    let closenessWeight =
      CLOSENESS_WEIGHT[opp.closeness.level] + (opp.closeness.fishing ? T.fishingBonus : 0);
    if (T.newSuitCloseness !== undefined && opp.closeness.level === 'building' && newSuitSignal(log, opp.seat)) {
      closenessWeight = Math.max(closenessWeight, T.newSuitCloseness);
    }
    const danger = riskWeight * closenessWeight;
    if (danger > worst) worst = danger;
  }

  const scale = state.players[seat]!.seatWind === 'east' && T.eastDangerScale !== undefined ? T.eastDangerScale : T.dangerScale;
  return worst * globalScale * scale;
}

/** Keep-value bonus for a lone dragon whose other copies are already visible (tuning.dragonSeenBonus). */
function seenDragonBonus(state: GameState, tile: Tile, hand: readonly Tile[]): number {
  const bonus = activeTuning().dragonSeenBonus;
  if (bonus === 0 || !isDragon(tile)) return 0;
  const key = tileKey(tile);
  if (hand.filter(t => tileKey(t) === key).length !== 1) return 0;   // only a lone dragon
  let seen = 0;
  for (const t of state.discardPool) if (tileKey(t) === key) seen += 1;
  for (const p of state.players) for (const m of p.melds) for (const t of m.tiles) if (tileKey(t) === key) seen += 1;
  return bonus * seen;
}

/**
 * Choose the tile to discard: the least useful in hand, after the defensive
 * overlay. Deterministic tie-break: lowest combined value, then prefer the
 * just-drawn tile (mimics drawing a dud and throwing it), then a stable order
 * by tile id.
 */
export function chooseDiscardTile(state: GameState, seat: SeatIndex, plan: HandPlan): TileId {
  const player = state.players[seat]!;
  const hand   = player.concealed;
  if (hand.length === 0) throw new Error('chooseDiscardTile: empty concealed hand');

  const justDrawn = state.lastDrawnTileId;
  // Computed once per discard decision, not once per candidate tile -- see
  // defensivePenalty's docstring (review finding 13).
  const table = inferTable(state);
  const T1 = activeTuning();
  const holdings = (T1.holdDefence || T1.pairDeadWeight || T1.pairEyeBelow) ? holdingsModel(state, seat, table, T1.holdDiscardedFactor ?? 0.4) : undefined;
  let bestId  = hand[0]!.id;
  let bestVal = Number.POSITIVE_INFINITY;
  let bestDrawn = false;

  const T0 = activeTuning();
  const live = T0.liveInfo && T0.outsWeight && !plan.special ? liveCounts(state, seat, T0.liveInfo, table) : null;
  // Per distinct tile kind: structure left after discarding it, and live improving draws.
  const outsInfo = new Map<string, { usable: number; outs: number }>();
  // Eye-or-discard: kinds held twice whose pung is unlikely (see AiTuning.pairEyeBelow).
  let deadPairs: ((i: number) => boolean) | undefined;
  if (live && holdings && T1.pairEyeBelow !== undefined) {
    const dead = new Set<number>();
    const held = new Map<string, number>();
    for (const t of hand) held.set(tileKey(t) as string, (held.get(tileKey(t) as string) ?? 0) + 1);
    for (const t of hand) {
      if (held.get(tileKey(t) as string) !== 2) continue;
      const i = tileIndex(t);
      if ((holdings.wall[i] ?? 0) < T1.pairEyeBelow) dead.add(i);
    }
    if (dead.size > 0) deadPairs = i => dead.has(i);
  }
  let uMax = -1;
  if (live) {
    for (const t of hand) {
      const k = tileKey(t) as string;
      if (outsInfo.has(k)) continue;
      const r = outsAfterDiscard(state, seat, plan, hand, t, live, deadPairs);
      outsInfo.set(k, r);
      if (r.usable > uMax) uMax = r.usable;
    }
  }

  for (const t of hand) {
    let v = keepValue(t, plan, hand) + defensivePenalty(state, seat, t, table, holdings) + seenDragonBonus(state, t, hand);
    if (holdings && T1.pairDeadWeight && !plan.special && hand.filter(x => tileKey(x) === tileKey(t)).length === 2) {
      // A pair whose third copy is unlikely to reach us is worth less as a pung start.
      v -= T1.pairDeadWeight * (1 - Math.min(1, holdings.wall[tileIndex(t)] ?? 0));
    }
    if (live) {
      // Live outs only separate discards that leave the hand equally well shaped.
      const r = outsInfo.get(tileKey(t) as string)!;
      if (r.usable === uMax) v -= T0.outsWeight! * r.outs;
    }
    const isDrawn = justDrawn !== undefined && t.id === justDrawn;
    if (
      v < bestVal ||
      (v === bestVal && isDrawn && !bestDrawn) ||
      (v === bestVal && isDrawn === bestDrawn && (t.id as string) < (bestId as string))
    ) {
      bestVal = v;
      bestId = t.id;
      bestDrawn = isDrawn;
    }
  }
  return bestId;
}

/**
 * Offence-ceiling experiment: how many live tiles would improve the hand left after discarding
 * `tile`, by the best-carving measure (`standardUsable`). Counts each live copy of a tile kind
 * that raises the usable count.
 */
function outsAfterDiscard(state: GameState, seat: SeatIndex, plan: HandPlan, hand: readonly Tile[], tile: Tile, live: readonly number[], noPairSet?: (i: number) => boolean): { usable: number; outs: number } {
  const rest = hand.filter(t => t.id !== tile.id);
  const counts = countVector(rest);
  const base0 = plan.mode === 'clean' && plan.targetSuit ? suitBase(plan.targetSuit) : -1;
  const allowed = base0 < 0 ? () => true : (i: number) => (i >= base0 && i < base0 + 9) || i >= 27;
  const opts = { setsNeeded: 4 - state.players[seat]!.melds.length, allowChow: true, needPair: true, allowed, ...(noPairSet ? { noPairSet } : {}) };
  const base = standardUsable(counts, opts);
  let outs = 0;
  for (let i = 0; i < TILE_INDEX_COUNT; i++) {
    const l = live[i] ?? 0;
    if (l <= 0 || !allowed(i)) continue;
    // Only kinds that touch what we hold can help.
    let near = (counts[i] ?? 0) > 0;
    if (!near && i < 27) {
      const off = i % 9;
      for (let d = -2; d <= 2 && !near; d++) { const j = off + d; if (d !== 0 && j >= 0 && j < 9 && (counts[i + d] ?? 0) > 0) near = true; }
    }
    if (!near) continue;
    counts[i] = (counts[i] ?? 0) + 1;
    if (standardUsable(counts, opts) > base) outs += l;
    counts[i] = (counts[i] ?? 0) - 1;
  }
  return { usable: base, outs };
}
