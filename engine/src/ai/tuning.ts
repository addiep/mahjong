/**
 * Module 4.8 -- AI tuning parameters.
 *
 * Every tunable constant of the heuristic AI lives here, with today's value as
 * the default. A `HeuristicController` built without a tuning behaves exactly
 * as before. The tournament harness (`simulate.ts`) builds controllers with
 * different tunings and measures which wins more.
 *
 * The AI layers read the *active* tuning via `activeTuning()`. Each controller
 * entry point wraps its (synchronous) work in `withTuning(...)`, so two
 * controllers with different tunings can sit at the same table without any
 * parameter being threaded through every function.
 */

/** Keep-values for discards: higher = held longer. Tiers are compared, so only the order matters. */
import { makeOddsLookup } from './odds-lookup.js';

export interface KeepTable {
  offSuitLone: number;
  offSuitWeak: number;
  offSuitStrong: number;
  offSuitRun: number;
  offSuitPair: number;
  guestWindClean: number;
  guestWindCleanPair: number;
  guestWindDirty: number;
  guestWindDirtyPair: number;
  inTerminal: number;
  inIsolated: number;
  inRun: number;
  dragon: number;
  ownWind: number;
  inPair: number;
  dragonPair: number;
  ownWindPair: number;
  honourTriplet: number;
  inTriplet: number;
}

export const DEFAULT_KEEP: Readonly<KeepTable> = {
  offSuitLone:        1,
  offSuitWeak:        2,
  offSuitStrong:      3,
  offSuitRun:         4,
  offSuitPair:        5,
  guestWindClean:     6,
  guestWindCleanPair: 7,
  guestWindDirty:     1,
  guestWindDirtyPair: 4,
  inTerminal:         8,
  inIsolated:         9,
  inRun:             10,
  dragon:             7,  // lone: shed before terminals and isolated tiles
  ownWind:            7,  // (simulator 2026-12-16; was 11 for both)
  inPair:            12,
  dragonPair:        14,
  ownWindPair:       14,
  honourTriplet:     15,
  inTriplet:         15,
};

/** How the AI treats chow claims. */
export type ChowMode =
  | 'standard'  // current rule: chow if it fits the plan, without breaking a live pair
  | 'never'     // never claim a chow (keep the hand concealed and pung-friendly)
  | 'always';   // chow whenever legal and it fits the plan, ignoring the pair/redundancy guards

export interface AiTuning {
  // --- Suit choice and clean/dirty (assessment.ts) ---
  /** After this many own discard turns, a still-messy hand goes dirty. */
  dirtySwitchTurn: number;
  /**
   * Deal-time suit commitment: if, at the AI's first turn, its best suit holds
   * fewer than this many concealed tiles, go dirty at once instead of
   * collecting a suit. 0 = never (the current behaviour).
   */
  cleanMinSuitTiles: number;
  /** Weights for scoring how promising a suit is. */
  suitWeights: { tile: number; pair: number; triplet: number; adjacency: number; meldTile: number; unpopular: number };
  /**
   * Subtracted from a suit's score for each opponent whose top guesses include
   * it. Lets the AI drift away from a suit others are collecting. 0 = off.
   */
  crowdPenalty: number;

  // --- Special hands (assessment.ts) ---
  /** Chance of completing a special target `away` swaps from done (index 0-4). */
  pComplete: number[];
  normalPlanEv: number;
  /** A special must beat the normal plan by this multiple. Infinity disables specials. */
  commitMargin: number;

  // --- Discarding (discard.ts) ---
  keep: Partial<KeepTable>;
  /** Overall weight of the defensive overlay (0 = ignore opponents' threats). */
  dangerScale: number;
  baseHonourRisk: number;
  pungOnlyShare: number;
  fishingBonus: number;
  /** Turns-left figure below which the hand counts as "late". */
  earlyGameTurns: number;
  minGlobalScale: number;

  /**
   * Added to a LONE dragon's keep-value for each copy of that dragon already
   * visible (discarded or in a meld): fewer copies left means a pung by someone
   * else is less likely and a pair for me is realistic. 0 = off (current behaviour).
   */
  dragonSeenBonus: number;

  // --- Claims (claims.ts) ---
  chowMode: ChowMode;

  /**
   * Odds test only (odds.ts). When set, once any special target is within
   * `away` tiles (and still feasible) the seat commits to the best one and
   * sticks to it until it is blocked or out of time. `name` is the per-hand
   * state (the harness gives each controller its own object and clears it).
   * Undefined = the normal commit rule.
   */
  stickyCommit?: { away: number; name: string | null };

  /**
   * Measured chance of completing a special hand (from the odds test), by hand,
   * tiles away and turns left. When set, replaces the pComplete guesses.
   * Return undefined for a hand with no measurement (falls back to pComplete).
   */
  oddsLookup?: ((name: string, away: number, turnsLeft: number) => number | undefined) | undefined;

  // --- 2026-12-17 experiments (all off by default) ---
  /** Keep-value of a lone / paired wind of the round that is not our own wind. */
  roundWindLone?: number | undefined;
  roundWindPair?: number | undefined;
  /** Claim a pung of the wind of the round even though it is not our own wind. */
  roundWindClaim?: boolean;
  /** Claimed kong v pung: 'standard' = honours always, suited tiles while early. */
  kongClaim?: 'standard' | 'always' | 'never';
  /** Declare concealed / added kongs ('standard') or never. */
  kongDeclare?: 'standard' | 'never';
  /** Turns-left figure below which a suited kong is replaced by pung-and-hold. */
  kongLateTurns?: number;
  /** Defence scale used when this seat is East (dealer pays and collects double). */
  eastDangerScale?: number;

  // --- 2026-12-18 offence-ceiling experiment (off by default; live-tiles.ts) ---
  /** How live-tile counts are estimated: 'public', 'model' or 'oracle' (cheating). Undefined = off. */
  liveInfo?: 'public' | 'model' | 'oracle';
  /** Discard choice: keep-value minus this times the live winning-draw count of the hand left after the discard. */
  outsWeight?: number;
  /** Suit choice: suit score plus this times the live tiles of that suit. */
  suitLiveWeight?: number;
  // --- 2026-12-18 Expert AI holdings model (holdings.ts; off by default) ---
  /** Defence: risk = this x holdings-model claim chance, replacing the read-confidence weight. Undefined = off. */
  holdDefence?: number;
  /** Holdings model: weight multiplier for an opponent who has already thrown that tile kind. */
  holdDiscardedFactor?: number;
  /** Pairs: lower the keep value of a pair by this x (1 - expected wall copies of that kind, capped at 1). */
  pairDeadWeight?: number;
  /**
   * 2026-12-19 eye-or-discard: a pair whose third copy is unlikely to come (holdings-model expected
   * wall copies of that kind below this) no longer counts as a pung start in the structure measure,
   * so it is kept only as the hand's pair or as chow material, else thrown. Undefined = off.
   */
  pairEyeBelow?: number;
  /**
   * 2026-12-19 threat signal: an opponent with 1 or 2 melds who has just thrown a suit they had
   * not thrown in their first 5+ discards is treated as at least this close to winning (the
   * closeness weights are building 0.15, near 0.6, ready 1). Undefined = off.
   */
  newSuitCloseness?: number;
  /**
   * 2026-12-19 pung claims by progress: claim a pung (when no kong is possible) only if it brings the
   * hand closer to winning by the structure measure (`standardUsable`), instead of always.
   * 'suited' applies the test to suit tiles only (dragon and wind pungs still always claimed); 'all' to every tile.
   * Undefined = off (the old behaviour: always claim a pung that fits the plan).
   */
  pungNeedsProgress?: 'suited' | 'all';
  /**
   * Hand-specific value of the ordinary plan, by the most tiles held in one suit
   * (concealed plus melded; index 0-14). The bar a special hand must beat is
   * max(normalPlanEv, table[n]) x commitMargin. Unset = the flat normalPlanEv.
   */
  normalPlanBySuit?: number[];
  /** A knitting read counts as an opponent collecting both of the suits it keeps (suit crowding and the unpopular bonus). Off = ignored, the old behaviour. */
  knitCrowding?: boolean;
  // --- 2026-12-18 live-tile claim rules (off by default) ---
  /** Chow (while chowMode is 'never'): claim only if at most this many live tiles would finish the shape instead. */
  chowLiveMax?: number;
  /** Chow (while chowMode is 'never'): claim only if the chance of drawing a finishing tile before the wall runs out is at most this. */
  chowDrawMax?: number;
  /** Table reads: the clean-hand bonus for a melded suit applies only while the opponent has thrown at most this many of that suit (unset = no limit, the old behaviour). */
  cleanMaxDiscards?: number;
}

export const DEFAULT_TUNING: Readonly<AiTuning> = {
  dirtySwitchTurn:   5,
  cleanMinSuitTiles: 0,
  suitWeights: { tile: 1, pair: 2, triplet: 4, adjacency: 1, meldTile: 2, unpopular: 2 },
  crowdPenalty:      0,
  pComplete:         [1, 0.45, 0.2, 0.08, 0.03],
  // 2026-12-20: raised from 40; +1.8 a hand over three seeds (flat 80 to 160 all similar). See SIMULATION-FINDINGS.md.
  normalPlanEv:      100,
  commitMargin:      1,
  // 2026-12-17: measured odds by hand, tiles away and turns left replace the guessed pComplete table.
  oddsLookup:        makeOddsLookup(),
  // 2026-12-17: round-wind handling (keep lone 7, pair 14, claim the pung).
  roundWindLone:     7,
  roundWindPair:     14,
  roundWindClaim:    true,
  keep:              {},
  dangerScale:       2,
  baseHonourRisk:    0.4,
  pungOnlyShare:     0.5,
  fishingBonus:      0.25,
  earlyGameTurns:    12,
  minGlobalScale:    0.2,
  dragonSeenBonus:   0,
  chowMode:          'never',   // scored more over 40,000 hands than chowing when it fits
  // 2026-12-18: among discards that leave the hand equally close to winning, prefer the one with more
  // live winning draws (public counting only). +10.9 +/- 2.3 a hand over 6,000 hands; flat from weight 4 up.
  liveInfo:          'public',
  outsWeight:        8,
  chowDrawMax:       0.25,
};

/** Build a tuning from partial overrides on top of the defaults. */
export function makeTuning(overrides: Partial<AiTuning> = {}): AiTuning {
  return {
    ...DEFAULT_TUNING,
    ...overrides,
    suitWeights: { ...DEFAULT_TUNING.suitWeights, ...(overrides.suitWeights ?? {}) },
    pComplete:   [...(overrides.pComplete ?? DEFAULT_TUNING.pComplete)],
    keep:        { ...(overrides.keep ?? {}) },
  };
}

let current: AiTuning = DEFAULT_TUNING as AiTuning;

/** The tuning in force for the call currently executing. */
export function activeTuning(): AiTuning { return current; }

/** The keep table with the active tuning's overrides applied. */
export function activeKeep(): KeepTable {
  const k = current.keep;
  return Object.keys(k).length === 0 ? (DEFAULT_KEEP as KeepTable) : { ...DEFAULT_KEEP, ...k };
}

/** Run `fn` (synchronously) with `tuning` active, restoring the previous one after. */
export function withTuning<T>(tuning: AiTuning, fn: () => T): T {
  const prev = current;
  current = tuning;
  try { return fn(); } finally { current = prev; }
}
