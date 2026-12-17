/**
 * Module 4.8 -- batch simulator and tournaments for the heuristic AI.
 *
 * Plays many full hands headless (all four seats are HeuristicControllers, each
 * with its own AiTuning), scores them exactly as the server does, and
 * aggregates per-variant statistics. Variants rotate through the seats from
 * hand to hand so the East advantage and seat order cancel out, and every
 * comparison is paired (A and B play the same deals), which makes small
 * differences visible with far fewer hands.
 *
 * Not machine learning: this measures, and a human decides what to adopt.
 *
 * Randomness: `buildWall` shuffles with Math.random, so runs are made
 * reproducible by swapping in a seeded generator for the duration of each hand.
 *
 * Dependencies: engine modules only. No UI, no server.
 */

import { buildWall } from '../wall.js';
import { DEFAULT_SCORING_CONFIG } from '../scoring-config.js';
{
  const c = DEFAULT_SCORING_CONFIG as { buriedTreasure: number; wrigglySnake: number; allPairsHonours: number; doubleLimit: number };
  if (process.env.SIM_BT)  c.buriedTreasure  = Number(process.env.SIM_BT);
  if (process.env.SIM_WS)  c.wrigglySnake    = Number(process.env.SIM_WS);
  if (process.env.SIM_APH) c.allPairsHonours = Number(process.env.SIM_APH);
  if (process.env.SIM_UW)  c.doubleLimit     = Number(process.env.SIM_UW);
}
import { createGameState, DEFAULT_CONFIG, GameConfig, GameState, SeatIndex } from '../game-state.js';
import { GameRunner } from '../game-runner.js';
import { scoreWinningHand, scoreExposedMelds } from '../scoring.js';
import { settleScores } from '../settlement.js';
import { isSuited, type SuitedTile } from '../tiles.js';
import { HeuristicController } from './heuristic-controller.js';
import { AiTuning } from './tuning.js';

// ─── Types ─────────────────────────────────────────────────────

export interface Variant {
  readonly label:  string;
  readonly tuning: AiTuning;
}

export interface SimOptions {
  readonly hands:            number;
  /** Base seed; hand k uses seed + k so every variant set sees the same deals. */
  readonly seed?:            number;
  readonly knittingEnabled?: boolean;
  /** 'traditional' (zero-sum, East doubles; default) or 'pool'. Drives `net`. */
  readonly payingSystem?:    'traditional' | 'pool';
}

/** What happened at one seat in one hand. */
export interface SeatHand {
  readonly variant:        number;   // index into the variants array
  readonly seat:           SeatIndex;
  readonly won:            boolean;
  readonly selfDraw:       boolean;
  readonly fed:            boolean;  // discarded the tile another seat won on
  readonly handScore:      number;   // winner's score, or loser's exposed-meld score
  readonly net:            number;   // settled points for this hand
  readonly openingMaxSuit: number;   // most tiles of one suit in the dealt hand
}

export interface HandOutcome {
  readonly hand:      number;
  readonly draw:      boolean;
  readonly turns:     number;        // discards made in the hand
  readonly seats:     readonly SeatHand[];
}

export interface VariantStats {
  readonly label:     string;
  seatHands:          number;
  wins:               number;
  selfDrawWins:       number;
  feeds:              number;
  winScoreSum:        number;
  netSum:             number;
  /** Opening max-suit count (dealt hand) -> seat-hands, wins, net. */
  byOpening:          Map<number, { n: number; wins: number; net: number }>;
}

export interface SimResult {
  readonly variants:  readonly VariantStats[];
  readonly hands:     number;
  readonly draws:     number;
  readonly avgTurns:  number;
  /** Per-hand outcomes, kept for paired comparisons. */
  readonly outcomes:  readonly HandOutcome[];
}

// ─── Seeded randomness ─────────────────────────────────────────

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ─── One hand ──────────────────────────────────────────────────

function openingMaxSuit(state: GameState, seat: SeatIndex): number {
  const counts: Record<string, number> = {};
  for (const t of state.players[seat]!.concealed) {
    if (isSuited(t)) {
      const s = (t as SuitedTile).suit;
      counts[s] = (counts[s] ?? 0) + 1;
    }
  }
  return Math.max(0, ...Object.values(counts));
}

/** Per-seat hand scores, as the server computes them (winner's total; losers' exposed melds). */
function handScores(state: GameState): number[] {
  const hr = state.handResult!;
  return state.players.map((p, i) => {
    if (i === hr.winnerSeat && hr.winningTile) {
      const concealed = hr.selfDraw ? p.concealed : [...p.concealed, hr.winningTile];
      return scoreWinningHand({
        concealed,
        declaredMelds:  p.melds,
        bonusTiles:     p.bonusTiles,
        winningTile:    hr.winningTile,
        winContext:     { source: hr.winSource ?? 'self-draw-wall', isLastWallTile: hr.isLastWallTile ?? false },
        seatWind:       p.seatWind,
        prevailingWind: state.prevailingWind,
        seat:           p.seat,
        gameConfig:     state.config,
        wonByDiscard:   !hr.selfDraw,
        robbingKong:    hr.robbedKong ?? false,
        openingHand:    hr.openingHand ?? false,
        firstDiscard:   hr.firstDiscard ?? false,
        lastDiscard:    hr.lastDiscard ?? false,
      }).total;
    }
    return scoreExposedMelds(p.melds, p.bonusTiles, undefined, p.seatWind, p.concealed, state.prevailingWind).total;
  });
}

/**
 * Plays one hand with `tunings[seat]` at each seat. Returns the outcome, with
 * `variant` left as the seat's index into `tunings` (the caller maps it).
 */
export async function playHand(
  tunings:  readonly AiTuning[],
  config:   GameConfig,
  seed:     number,
  system:   'traditional' | 'pool' = 'traditional',
): Promise<{ draw: boolean; turns: number; seats: Omit<SeatHand, 'variant'>[] }> {
  const realRandom = Math.random;
  Math.random = mulberry32(seed);
  let state: GameState;
  try {
    const deal = buildWall(config.playerCount, config.deadWall ?? false);
    state = createGameState(config, deal, tunings.map((_, i) => `AI${i}`));
  } finally {
    Math.random = realRandom;
  }
  const opening = state.players.map((_, i) => openingMaxSuit(state, i as SeatIndex));

  const controllers = tunings.map((t, i) => new HeuristicController(i as SeatIndex, t));
  const final = await new GameRunner(state, controllers).run();
  const hr = final.handResult!;
  const draw = hr.reason !== 'win' || hr.winnerSeat === null;

  const scores = draw ? tunings.map(() => 0) : handScores(final);
  let deltas: number[] = tunings.map(() => 0);
  if (!draw) {
    deltas = system === 'traditional'
      ? [...settleScores({ handScores: scores, winnerSeat: hr.winnerSeat!, playerCount: config.playerCount }).deltas]
      : [...scores];
  }

  // Who fed the winning discard? The last logged discard claimed by the winner.
  let feeder: SeatIndex | null = null;
  if (!draw && hr.selfDraw === false) {
    const log = final.discardLog ?? [];
    for (let i = log.length - 1; i >= 0; i--) {
      if (log[i]!.claimedBy === hr.winnerSeat) { feeder = log[i]!.seat; break; }
    }
  }

  return {
    draw,
    turns: final.discardLog?.length ?? 0,
    seats: tunings.map((_, i) => ({
      seat:           i as SeatIndex,
      won:            !draw && hr.winnerSeat === i,
      selfDraw:       !draw && hr.winnerSeat === i && hr.selfDraw === true,
      fed:            feeder === i,
      handScore:      scores[i] ?? 0,
      net:            deltas[i] ?? 0,
      openingMaxSuit: opening[i] ?? 0,
    })),
  };
}

// ─── Many hands ────────────────────────────────────────────────

/**
 * Plays `opts.hands` hands. In hand k, seat s is played by
 * `variants[(s + k) % variants.length]`, so every variant visits every seat.
 * With 2 variants hands 2j and 2j+1 are the SAME deal with the variants swapped
 * between seats (duplicate format, as in bridge): most of the luck of the deal
 * cancels, so far fewer hands are needed to see a real difference.
 */
export async function simulate(variants: readonly Variant[], opts: SimOptions): Promise<SimResult> {
  const n = variants.length;
  const config: GameConfig = {
    ...DEFAULT_CONFIG,
    knittingEnabled: opts.knittingEnabled ?? false,
    payingSystem:    opts.payingSystem ?? 'traditional',
  };
  const seed0 = opts.seed ?? 1;
  const stats: VariantStats[] = variants.map(v => ({
    label: v.label, seatHands: 0, wins: 0, selfDrawWins: 0, feeds: 0,
    winScoreSum: 0, netSum: 0, byOpening: new Map(),
  }));
  const outcomes: HandOutcome[] = [];
  let draws = 0;
  let turnSum = 0;

  for (let k = 0; k < opts.hands; k++) {
    const assignment = [0, 1, 2, 3].map(s => (s + k) % n);
    const r = await playHand(assignment.map(a => variants[a]!.tuning), config, seed0 + (n === 2 ? k >> 1 : k), config.payingSystem);
    if (r.draw) draws += 1;
    turnSum += r.turns;

    const seats: SeatHand[] = r.seats.map(sh => ({ ...sh, variant: assignment[sh.seat]! }));
    outcomes.push({ hand: k, draw: r.draw, turns: r.turns, seats });

    for (const sh of seats) {
      const st = stats[sh.variant]!;
      st.seatHands += 1;
      st.netSum    += sh.net;
      if (sh.won) { st.wins += 1; st.winScoreSum += sh.handScore; if (sh.selfDraw) st.selfDrawWins += 1; }
      if (sh.fed) st.feeds += 1;
      const b = st.byOpening.get(sh.openingMaxSuit) ?? { n: 0, wins: 0, net: 0 };
      b.n += 1; b.net += sh.net; if (sh.won) b.wins += 1;
      st.byOpening.set(sh.openingMaxSuit, b);
    }
  }

  return { variants: stats, hands: opts.hands, draws, avgTurns: turnSum / Math.max(1, opts.hands), outcomes };
}

// ─── Paired comparison ─────────────────────────────────────────

export interface MetricDiff {
  /** Mean of (A - B) per seat per hand, paired by deal. */
  readonly diff: number;
  /** Half-width of the 95% confidence interval. */
  readonly ci:   number;
  /** True when the interval excludes zero. */
  readonly significant: boolean;
  readonly meanA: number;
  readonly meanB: number;
}

export interface Comparison {
  readonly a:        string;
  readonly b:        string;
  readonly hands:    number;
  /** Own hand score per seat-hand (the pool paying system). */
  readonly pool:     MetricDiff;
  /** Settled points per seat-hand (traditional paying system, zero-sum). */
  readonly trad:     MetricDiff;
  /** Secondary: how often each variant wins. */
  readonly winRateA: number;
  readonly winRateB: number;
  readonly winRateDiff:   number;
  readonly winRateDiffCI: number;
}

function meanCI(xs: number[]): [number, number] {
  const m = xs.reduce((t, x) => t + x, 0) / Math.max(1, xs.length);
  const v = xs.reduce((t, x) => t + (x - m) ** 2, 0) / Math.max(1, xs.length - 1);
  return [m, 1.96 * Math.sqrt(v / Math.max(1, xs.length))];
}

/**
 * Paired A-vs-B comparison from a two-variant `simulate` result. Hands are
 * grouped by deal (2j, 2j+1 are the same deal with the variants swapped), so
 * each sample is one deal's total for A minus B.
 */
export function compare(result: SimResult, aIndex = 0, bIndex = 1): Comparison {
  const per = (o: HandOutcome, v: number, f: (s: SeatHand) => number): number => {
    const xs = o.seats.filter(s => s.variant === v);
    return xs.reduce((t, s) => t + f(s), 0) / Math.max(1, xs.length);
  };
  const series = (f: (s: SeatHand) => number): { d: number[]; a: number[]; b: number[] } => {
    const d: number[] = [], a: number[] = [], b: number[] = [];
    for (let j = 0; j + 1 < result.outcomes.length; j += 2) {
      const o1 = result.outcomes[j]!, o2 = result.outcomes[j + 1]!;
      const av = per(o1, aIndex, f) + per(o2, aIndex, f);
      const bv = per(o1, bIndex, f) + per(o2, bIndex, f);
      a.push(av / 2); b.push(bv / 2); d.push((av - bv) / 2);
    }
    return { d, a, b };
  };
  const md = (f: (s: SeatHand) => number): MetricDiff => {
    const { d, a, b } = series(f);
    const [diff, ci] = meanCI(d);
    return { diff, ci, significant: Math.abs(diff) > ci, meanA: meanCI(a)[0], meanB: meanCI(b)[0] };
  };
  const win = series(s => (s.won ? 1 : 0));
  const [wd, wci] = meanCI(win.d);
  return {
    a: result.variants[aIndex]!.label, b: result.variants[bIndex]!.label, hands: result.hands,
    pool: md(s => s.handScore), trad: md(s => s.net),
    winRateA: meanCI(win.a)[0], winRateB: meanCI(win.b)[0],
    winRateDiff: wd, winRateDiffCI: wci,
  };
}
