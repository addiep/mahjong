/**
 * Odds test -- how likely is a special hand to be completed?
 *
 * For every seat at every discard turn, scanTargets reports how many tiles
 * away each special hand is. The first time a seat reaches a given distance
 * for a given target in a hand, we record (target, away, turns left) and, when
 * the hand ends, whether that seat won with that target.
 *
 * Two kinds of seat:
 *   'committed' -- once a target is within N tiles it commits and sticks to it
 *                  (tuning.stickyCommit). This measures the odds for someone
 *                  who really goes for it.
 *   'normal'    -- the shipped AI. This shows what happens in ordinary play
 *                  (which understates the odds: tiles for the hand get thrown).
 *
 * Two record scopes:
 *   'chosen' -- the seat's committed target only (committed seats): what the
 *               AI's pComplete table is trying to predict.
 *   'scan'   -- every non-blocked target within 5 tiles, whoever is chasing it.
 *
 * Local only; no effect on the live game.
 */
import { buildWall } from '../wall.js';
import { createGameState, DEFAULT_CONFIG, GameConfig, GameState, SeatIndex } from '../game-state.js';
import { GameRunner, PlayerController } from '../game-runner.js';
import { scoreWinningHand } from '../scoring.js';
import { DiscardAction } from '../turn-engine.js';
import { ClaimDecision } from '../game-state.js';
import { HeuristicController } from './heuristic-controller.js';
import { buildScanContext, scanTargets } from './targets.js';
import { AiTuning, makeTuning } from './tuning.js';

export type Mode  = 'committed' | 'normal';
export type Scope = 'chosen' | 'scan';

export interface Visit { scope: Scope; mode: Mode; target: string; away: number; turnsLeft: number }
export interface Cell  { n: number; got: number; anySpecial: number; won: number }

class OddsController implements PlayerController {
  private inner: HeuristicController;
  private seen = new Set<string>();
  private lastMoves = 0;
  readonly visits: Visit[] = [];
  /** Visits of the current hand, resolved when the hand ends. */
  constructor(private readonly seat: SeatIndex, private readonly tuning: AiTuning, readonly mode: Mode) {
    this.inner = new HeuristicController(seat, tuning);
  }

  async getDiscardAction(state: GameState, seat: SeatIndex): Promise<DiscardAction> {
    const moves = state.discardLog?.length ?? state.discardPool.length;
    if (moves < this.lastMoves) { this.seen.clear(); if (this.tuning.stickyCommit) this.tuning.stickyCommit.name = null; }
    this.lastMoves = moves;

    const player = state.players[seat]!;
    const ctx = buildScanContext(state, seat);
    const scan = scanTargets({ concealed: player.concealed, melds: player.melds }, ctx);
    const turnsLeft = Math.floor(state.wall.live.length / state.config.playerCount);

    const action = await this.inner.getDiscardAction(state, seat);

    const note = (scope: Scope, target: string, away: number) => {
      const key = `${scope}|${target}|${away}`;
      if (this.seen.has(key)) return;
      this.seen.add(key);
      this.visits.push({ scope, mode: this.mode, target, away, turnsLeft });
    };
    for (const t of scan) if (!t.blocked && t.away <= 5) note('scan', t.name, t.away);
    const chosen = this.tuning.stickyCommit?.name;
    if (chosen) {
      const t = scan.find(x => x.name === chosen);
      if (t && !t.blocked) note('chosen', t.name, t.away);
    }
    return action;
  }

  getClaimDecision(state: GameState, seat: SeatIndex): Promise<ClaimDecision> {
    return this.inner.getClaimDecision(state, seat);
  }
}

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

export interface OddsOptions {
  hands: number;
  seed: number;
  knit: boolean;
  /** Committed seats commit once a target is within this many tiles. */
  commitAway: number;
}

export type Tally = Map<string, Cell>;

/** Cell key: scope|mode|target|away|turnsLeft */
export async function runOdds(opts: OddsOptions): Promise<{ tally: Tally; unmatched: Map<string, number>; hands: number; wins: number }> {
  const tally: Tally = new Map();
  const unmatched = new Map<string, number>();
  const config: GameConfig = { ...DEFAULT_CONFIG, knittingEnabled: opts.knit, payingSystem: 'pool' };
  let wins = 0;

  for (let k = 0; k < opts.hands; k++) {
    const real = Math.random;
    Math.random = mulberry32(opts.seed + k);
    let state: GameState;
    try { state = createGameState(config, buildWall(config.playerCount, config.deadWall ?? false), ['A', 'B', 'C', 'D']); }
    finally { Math.random = real; }

    // Two committed seats and two normal ones; which two alternates by hand.
    const controllers = [0, 1, 2, 3].map(i => {
      const committed = (i + k) % 2 === 0;
      const tuning = makeTuning(committed ? { stickyCommit: { away: opts.commitAway, name: null } } : {});
      return new OddsController(i as SeatIndex, tuning, committed ? 'committed' : 'normal');
    });
    const final = await new GameRunner(state, controllers).run();
    const hr = final.handResult!;
    const winner = hr.reason === 'win' && hr.winnerSeat !== null ? hr.winnerSeat : null;
    let special: string | null = null;
    if (winner !== null && hr.winningTile) {
      const p = final.players[winner]!;
      const concealed = hr.selfDraw ? p.concealed : [...p.concealed, hr.winningTile];
      special = scoreWinningHand({
        concealed, declaredMelds: p.melds, bonusTiles: p.bonusTiles, winningTile: hr.winningTile,
        winContext: { source: hr.winSource ?? 'self-draw-wall', isLastWallTile: hr.isLastWallTile ?? false },
        seatWind: p.seatWind, prevailingWind: final.prevailingWind, seat: p.seat, gameConfig: final.config,
        wonByDiscard: !hr.selfDraw, robbingKong: hr.robbedKong ?? false, openingHand: hr.openingHand ?? false,
        firstDiscard: hr.firstDiscard ?? false, lastDiscard: hr.lastDiscard ?? false,
      }).specialHand;
      wins += 1;
      if (special) unmatched.set(special, (unmatched.get(special) ?? 0) + 1);
    }

    for (const c of controllers) {
      const seat = controllers.indexOf(c);
      for (const v of c.visits) {
        const key = `${v.scope}|${v.mode}|${v.target}|${v.away}|${v.turnsLeft}`;
        const cell = tally.get(key) ?? { n: 0, got: 0, anySpecial: 0, won: 0 };
        cell.n += 1;
        if (winner === seat) {
          cell.won += 1;
          if (special) cell.anySpecial += 1;
          if (special === v.target) cell.got += 1;
        }
        tally.set(key, cell);
      }
    }
  }
  return { tally, unmatched, hands: opts.hands, wins };
}
