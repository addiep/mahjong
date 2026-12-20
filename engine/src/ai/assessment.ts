/**
 * Module 4.2 -- AI Hand Assessment (the plan)
 *
 * Pure functions that look at a seat's own hand (plus public table signals) and
 * produce a HandPlan: which suit to collect, whether to play clean or dirty, and
 * (later, Module 4.6) whether to chase a special hand.
 *
 * This is the layer where the AI's cleverness lives. The action layer
 * (discard.ts / claims.ts) just reads the plan. The plan is re-assessed every
 * turn rather than fixed at the deal, so it can switch mid-hand. The clean->dirty
 * switch is sticky: once dirty, a hand stays dirty.
 *
 * Reads only the seat's own hand and public information (exposed melds, discards
 * via the inference engine). Never inspects opponents' concealed tiles.
 *
 * Dependencies: tiles.ts, game-state.ts, inference.ts. No UI, no side effects.
 */

import {
  Suit, Wind, Tile, SuitedTile,
  isSuited, isWind, isDragon, tileKey, SUITS,
} from '../tiles.js';
import { GameState, SeatIndex } from '../game-state.js';
import { TableInference } from '../inference.js';
import {
  TargetAssessment, scanTargets, buildScanContext, targetSpecByName,
} from './targets.js';
import { activeTuning } from './tuning.js';
import { liveCounts } from './live-tiles.js';

export type AiMode = 'clean' | 'dirty';

/**
 * A special hand the AI has committed to this turn (Module 4.6). The target's
 * keep / seek sets override the keep-values in discard.ts and bias the claim
 * choices in claims.ts. Re-evaluated every turn, so the AI can adopt or
 * abandon a target as the hand drifts.
 */
export interface SpecialPlan extends TargetAssessment {
  /** Claiming any meld kills this target (first-group wall-draw rule). */
  readonly concealedOnly: boolean;
  /**
   * The winning tile must also be self-drawn (Mixed Pungs, Buried Treasure).
   * Surfaced for the hint and the UI; the AI still takes any legal win when one
   * is offered, per the Module 4.4 baseline ("no holding back for a bigger
   * hand") -- claiming the win merely scores it as an ordinary hand instead.
   */
  readonly lastTileMustBeSelfDrawn: boolean;
}

/** The per-turn plan that drives an AI seat's discards and claims. */
export interface HandPlan {
  readonly seat:       SeatIndex;
  readonly mode:       AiMode;
  /** The suit the AI is collecting; null in dirty mode (build in any suit). */
  readonly targetSuit: Suit | null;
  /** The AI's own seat wind (kept like a dragon, since its pung doubles). */
  readonly seatWind:   Wind;
  /** The wind of the round (for the round-wind experiments). */
  readonly roundWind?: Wind;
  /** The special hand the AI is chasing, or null for the normal suit plan (Module 4.6). */
  readonly special:    SpecialPlan | null;
  /** Per-suit usefulness scores, for tests and the hint panel. */
  readonly suitScores: Readonly<Record<Suit, number>>;
}

/**
 * After this many of the AI's own discard turns, if the hand is still hard to
 * clean, switch to a dirty hand and build melds fastest. Hard-coded for the
 * baseline; tunable (DESIGN Module 4.2 / Decisions Log 2026-06-19).
 */
export const DIRTY_SWITCH_TURN = 5;

// --- Special-hand commit policy (Module 4.6) -----

/**
 * pComplete: a small calibrated table of the chance of completing a target
 * that is `away` tile-swaps from done, given enough turns. Indexed by `away`
 * (0-4); 5+ away is treated as hopeless. Deliberately rough -- special scores
 * dwarf normal hands, so feasibility matters more than precise probabilities.
 */
const P_COMPLETE = [1, 0.45, 0.2, 0.08, 0.03] as const;

/** Rough expected value of playing on with the normal suit plan. */
const NORMAL_PLAN_EV = 40;

/** A special must clearly win: commit only when its EV is this multiple of normal. */
const COMMIT_MARGIN = 2;

/**
 * The hint nudge (Module 4.7) speaks up as soon as a target matches the normal
 * plan's expectation. Since the 2026-12-16 tuning the AI commits at the same
 * bar (commitMargin 1), so nudge and commitment now agree.
 */
const NUDGE_MARGIN = 1;

/**
 * The hint's own bar (expected points) for suggesting a special hand. Lower than the AI's
 * `normalPlanEv`, which was raised to 100 on 2026-12-20 because chasing specials at that bar
 * lost points: a human can still enjoy aiming for a hand that is four or five tiles away, such
 * as Wriggly Snake (about 10% to finish, so about 50 points). The nudge only names the hand.
 */
const NUDGE_BAR = 20;

/**
 * The best feasible special target whose EV meets `margin` x the normal-plan
 * expectation, or null. Shared by the AI commit policy and the human nudge.
 */
function bestSpecialTarget(
  state: GameState, seat: SeatIndex, margin: number, bar: number = activeTuning().normalPlanEv,
): SpecialPlan | null {
  const player = state.players[seat]!;
  const ctx = buildScanContext(state, seat);
  const ranked = scanTargets({ concealed: player.concealed, melds: player.melds }, ctx);

  const turnsLeft = Math.floor(state.wall.live.length / state.config.playerCount);

  let best: { plan: SpecialPlan; ev: number } | null = null;
  for (const t of ranked) {
    const pComplete = activeTuning().pComplete;
    if (t.blocked || t.away >= pComplete.length) continue;
    if (t.away > turnsLeft) continue;                 // cannot finish in time
    const measured = activeTuning().oddsLookup?.(t.name, t.away, turnsLeft);
    const ev = (measured ?? pComplete[t.away]!) * t.score;
    if (!best || ev > best.ev) {
      const spec = targetSpecByName(t.name);
      best = {
        plan: {
          ...t,
          concealedOnly: spec?.concealedOnly ?? true,
          lastTileMustBeSelfDrawn: spec?.lastTileMustBeSelfDrawn ?? false,
        },
        ev,
      };
    }
  }

  let barNow = bar;
  const bySuit = activeTuning().normalPlanBySuit;
  if (bySuit) {
    const n: Record<string, number> = { bamboo: 0, characters: 0, circles: 0 };
    for (const t of player.concealed) if (isSuited(t)) n[(t as SuitedTile).suit]! += 1;
    for (const m of player.melds) for (const t of m.tiles) if (isSuited(t)) n[(t as SuitedTile).suit]! += 1;
    const most = Math.max(n.bamboo!, n.characters!, n.circles!);
    barNow = Math.max(barNow, bySuit[Math.min(most, bySuit.length - 1)] ?? 0);
  }
  if (best && best.ev >= barNow * margin) return best.plan;
  return null;
}

/**
 * Decide whether to commit to a special hand this turn. Runs scanTargets on
 * the seat's own hand; for each non-blocked target computes
 * `EV = pComplete(away) x score` and commits to the best only when it clearly
 * beats the normal plan and is still feasible in the turns remaining.
 */
export function chooseSpecialTarget(state: GameState, seat: SeatIndex): SpecialPlan | null {
  const sticky = activeTuning().stickyCommit;
  if (sticky) return stickySpecialTarget(state, seat, sticky);
  return bestSpecialTarget(state, seat, activeTuning().commitMargin);
}

/**
 * Odds test: commit to a target once it is within `sticky.away` tiles and keep
 * it until it is blocked or cannot finish in the turns left. Ignores the EV
 * bar on purpose, so the odds of finishing can be measured for seats that
 * really do chase the hand.
 */
function stickySpecialTarget(
  state: GameState, seat: SeatIndex, sticky: { away: number; name: string | null },
): SpecialPlan | null {
  const player = state.players[seat]!;
  const ctx = buildScanContext(state, seat);
  const ranked = scanTargets({ concealed: player.concealed, melds: player.melds }, ctx);
  const turnsLeft = Math.floor(state.wall.live.length / state.config.playerCount);
  const toPlan = (t: (typeof ranked)[number]): SpecialPlan => {
    const spec = targetSpecByName(t.name);
    return { ...t, concealedOnly: spec?.concealedOnly ?? true, lastTileMustBeSelfDrawn: spec?.lastTileMustBeSelfDrawn ?? false };
  };
  if (sticky.name !== null) {
    const t = ranked.find(r => r.name === sticky.name);
    if (t && !t.blocked && t.away <= turnsLeft) return toPlan(t);
    sticky.name = null;                       // gave up: blocked or out of time
  }
  const pc = activeTuning().pComplete;
  let best: (typeof ranked)[number] | null = null;
  let bestEv = -1;
  for (const t of ranked) {
    if (t.blocked || t.away > sticky.away || t.away > turnsLeft) continue;
    const ev = (pc[t.away] ?? 0) * t.score;
    if (ev > bestEv) { best = t; bestEv = ev; }
  }
  if (!best) return null;
  sticky.name = best.name;
  return toPlan(best);
}

/**
 * Module 4.7: the special-hand nudge for the human hint. Same machinery as
 * the commit policy but with the looser NUDGE_MARGIN, so the hint suggests a
 * target the AI itself would not (yet) commit to. Only the name is surfaced
 * to the player (Adam: keep it to just the name).
 */
export function nudgeSpecialTarget(state: GameState, seat: SeatIndex): SpecialPlan | null {
  return bestSpecialTarget(state, seat, NUDGE_MARGIN, NUDGE_BAR);
}

// --- Weights (tunable) -----
// Defaults live in tuning.ts (suitWeights): tile 1, pair 2, triplet 4,
// adjacency 1, meldTile 2, unpopular 2.

interface SuitStats {
  count:     number;  // concealed suited tiles in this suit
  pairs:     number;
  triplets:  number;
  adjacency: number;
  meldTiles: number;  // tiles of exposed melds in this suit
}

function emptyStats(): SuitStats {
  return { count: 0, pairs: 0, triplets: 0, adjacency: 0, meldTiles: 0 };
}

/** Count concealed tiles by their kind key. */
function countByKey(tiles: readonly Tile[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of tiles) {
    const k = tileKey(t) as string;
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

/** Per-suit statistics over a seat's concealed tiles and exposed melds. */
function suitStatsFor(state: GameState, seat: SeatIndex): Record<Suit, SuitStats> {
  const stats: Record<Suit, SuitStats> = {
    bamboo:     emptyStats(),
    characters: emptyStats(),
    circles:    emptyStats(),
  };
  const player = state.players[seat]!;

  // Per-suit value presence for pairs / triplets / adjacency.
  for (const suit of SUITS) {
    const valueCounts = new Map<number, number>();
    for (const t of player.concealed) {
      if (isSuited(t) && (t as SuitedTile).suit === suit) {
        const v = (t as SuitedTile).value;
        valueCounts.set(v, (valueCounts.get(v) ?? 0) + 1);
        stats[suit].count += 1;
      }
    }
    for (const [, c] of valueCounts) {
      if (c >= 3) stats[suit].triplets += 1;
      else if (c === 2) stats[suit].pairs += 1;
    }
    for (let v = 1; v <= 9; v++) {
      if (!valueCounts.has(v)) continue;
      if (valueCounts.has(v + 1)) stats[suit].adjacency += 1;       // run partner
      else if (valueCounts.has(v + 2)) stats[suit].adjacency += 1;  // gap partner
    }
  }

  // Exposed melds (chows / pungs / kongs) in a suit strongly confirm it.
  for (const meld of player.melds) {
    const first = meld.tiles[0];
    if (first && isSuited(first)) {
      stats[(first as SuitedTile).suit].meldTiles += meld.tiles.length;
    }
  }

  return stats;
}

function scoreSuit(s: SuitStats): number {
  const W = activeTuning().suitWeights;
  return (
    s.count     * W.tile +
    s.pairs     * W.pair +
    s.triplets  * W.triplet +
    s.adjacency * W.adjacency +
    s.meldTiles * W.meldTile
  );
}

/** How many opponents' top guesses include each suit. */
function suitCrowding(inference: TableInference | undefined, seat: SeatIndex): Record<Suit, number> {
  const n: Record<Suit, number> = { bamboo: 0, characters: 0, circles: 0 };
  if (!inference) return n;
  for (const p of inference.players) {
    if (p.seat === seat) continue;
    for (const g of p.topGuesses) {
      if (g.kind === 'bamboo' || g.kind === 'characters' || g.kind === 'circles') n[g.kind] += 1;
      else if (g.kind === 'knitting' && g.suits && activeTuning().knitCrowding) for (const s of g.suits) n[s] += 1;
    }
  }
  return n;
}

/** Suits that at least one opponent appears to be collecting (clean suited target). */
function popularSuits(inference: TableInference | undefined, seat: SeatIndex): Set<Suit> {
  const popular = new Set<Suit>();
  if (!inference) return popular;
  for (const p of inference.players) {
    if (p.seat === seat) continue;
    for (const g of p.topGuesses) {
      if (g.kind === 'bamboo' || g.kind === 'characters' || g.kind === 'circles') {
        popular.add(g.kind);
      } else if (g.kind === 'knitting' && g.suits && activeTuning().knitCrowding) {
        for (const s of g.suits) popular.add(s);
      }
    }
  }
  return popular;
}

/**
 * Assess a seat's hand and produce its plan.
 *
 * @param prevMode    the seat's mode last turn (sticky: 'dirty' stays 'dirty').
 * @param turnsTaken  how many discard turns this seat has had this hand.
 * @param inference   optional table inference, used only to lean toward a suit
 *                    opponents are not collecting (easier tiles to claim).
 */
export function assessHand(
  state:      GameState,
  seat:       SeatIndex,
  prevMode:   AiMode,
  turnsTaken: number,
  inference?: TableInference,
): HandPlan {
  const player = state.players[seat]!;
  const stats  = suitStatsFor(state, seat);
  const tuning  = activeTuning();
  const popular = popularSuits(inference, seat);
  const crowd   = suitCrowding(inference, seat);
  const unpopularBonus = (suit: Suit) =>
    (popular.has(suit) ? 0 : tuning.suitWeights.unpopular) - tuning.crowdPenalty * crowd[suit];

  // Offence-ceiling experiment: favour the suit with more live tiles still to come.
  const live = tuning.liveInfo && tuning.suitLiveWeight ? liveCounts(state, seat, tuning.liveInfo, inference) : null;
  const liveBonus = (suit: Suit): number => {
    if (!live) return 0;
    const base = SUITS.indexOf(suit) * 9;
    let n = 0;
    for (let i = base; i < base + 9; i++) n += live[i] ?? 0;
    return tuning.suitLiveWeight! * n;
  };

  const suitScores: Record<Suit, number> = {
    bamboo:     scoreSuit(stats.bamboo)     + (stats.bamboo.count     > 0 ? unpopularBonus('bamboo')     + liveBonus('bamboo')     : 0),
    characters: scoreSuit(stats.characters) + (stats.characters.count > 0 ? unpopularBonus('characters') + liveBonus('characters') : 0),
    circles:    scoreSuit(stats.circles)    + (stats.circles.count    > 0 ? unpopularBonus('circles')    + liveBonus('circles')    : 0),
  };

  // Target suit = highest score among suits we actually hold/meld.
  let targetSuit: Suit | null = null;
  let best = -1;
  for (const suit of SUITS) {
    const present = stats[suit].count > 0 || stats[suit].meldTiles > 0;
    if (present && suitScores[suit] > best) {
      best = suitScores[suit];
      targetSuit = suit;
    }
  }

  // Mode: sticky dirty; otherwise clean until the turn-5 hard-to-clean switch.
  let mode: AiMode = 'clean';
  if (prevMode === 'dirty') {
    mode = 'dirty';
  } else if (turnsTaken === 0 && tuning.cleanMinSuitTiles > 0 && targetSuit !== null
             && stats[targetSuit].count < tuning.cleanMinSuitTiles) {
    mode = 'dirty';   // weak deal for any one suit: do not try to go clean
  } else if (turnsTaken >= tuning.dirtySwitchTurn && targetSuit !== null) {
    const onTarget  = stats[targetSuit].count;
    const offTarget = SUITS.reduce((sum, s) => sum + (s === targetSuit ? 0 : stats[s].count), 0);
    if (offTarget > onTarget) mode = 'dirty';  // still more off-suit than target -> hard to clean
  }

  return {
    seat,
    mode,
    targetSuit: mode === 'dirty' ? null : targetSuit,
    seatWind:   player.seatWind,
    roundWind:  state.prevailingWind,
    special:    chooseSpecialTarget(state, seat),
    suitScores,
  };
}

/** True if a tile would belong in / advance the given plan (used by the action layer). */
export function tileFitsPlan(tile: Tile, plan: HandPlan): boolean {
  if (isDragon(tile)) return true;
  if (isWind(tile))   return tile.wind === plan.seatWind;  // own wind only
  if (isSuited(tile)) {
    if (plan.mode === 'dirty') return true;
    return (tile as SuitedTile).suit === plan.targetSuit;
  }
  return false;
}

/** Count concealed copies of a tile's kind. Exported for the action layer/tests. */
export function concealedCountOf(concealed: readonly Tile[], tile: Tile): number {
  return countByKey(concealed).get(tileKey(tile) as string) ?? 0;
}
