/**
 * Module 3.3/3.4 -- Authoritative Game Session + Resilience
 *
 * filterStateForSeat  -- strips opponent concealed tiles before broadcasting;
 *                        at HAND_OVER also reveals the winner's hand.
 * computeEvents       -- derives the human-readable event lines for the sidebar
 *                        by diffing consecutive states. Runs server-side in
 *                        broadcastState, which sees every engine dispatch, so it
 *                        is immune to the client-side React batching that used
 *                        to drop the discard a player makes right after a claim.
 * FallbackController  -- bridges game_action socket events to PlayerController;
 *                        falls back to the AI ONLY on disconnect (Module 3.4);
 *                        supports mid-hand socket reattach for reconnecting
 *                        players. A connected human seat waits indefinitely --
 *                        there is no turn timeout (removed 2026-06-21 at Adam's
 *                        request: the game must never move on for a player who
 *                        is present but simply has not acted yet).
 *                        Exception: during ROBBING_KONG, if the player cannot
 *                        win on the robbed tile the server auto-passes them
 *                        immediately (the client ActionBar shows nothing, so
 *                        no CLAIM_RESPONSE socket event would ever arrive).
 * startGameSession    -- runs back-to-back hands until the creator leaves.
 *
 * Security note: the GAME_PASSWORD is checked in lobby.ts before any session
 * starts; this module never sees the password.
 */

import type { Server, Socket } from 'socket.io';
import {
  type GameState,
  type GameConfig,
  type SeatIndex,
  type DiscardAction,
  type ClaimDecision,
  type Tile,
  type TileId,
  type Action,
  type PlayerController,
  type ScoreResult,
  type WinContext,
  type Wind,
  type HandResult,
  GameRunner,
  HeuristicController,
  ClaimGate,
  REACH_MS,
  canPung,
  canKong,
  canChow,
  isBarred,
  buildWall,
  throwDice,
  diceTotal,
  wallSeatFor,
  dealDurationMs,
  OPENING_MS,
  type Dice,
  createGameState,
  dispatch,
  DEFAULT_CONFIG,
  isSuited,
  isWind,
  isDragon,
  isWinningHand,
  scoreWinningHand,
  scoreExposedMelds,
  settleScores,
  TRADITIONAL_STARTING_STAKE,
} from '@mahjong/engine';
import type {
  ServerToClientEvents,
  ClientToServerEvents,
  GameActionPayload,
  HandScorePayload,
} from './events.js';
import type { ServerState } from './server-state.js';

type TypedServer = Server<ClientToServerEvents, ServerToClientEvents>;
type TypedSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

// (Turn-timeout constant removed 2026-06-21: a connected human seat waits
// indefinitely; the AI only takes over on a genuine disconnect.)

// ---------------------------------------------------------------------------
// Event derivation (authoritative -- runs on every engine dispatch)
// ---------------------------------------------------------------------------

/** Human-readable tile name, e.g. '3 of bamboo', 'east wind', 'red dragon'. */
function tileName(tile: Tile): string {
  if (isSuited(tile)) return `${tile.value} of ${tile.suit}`;
  if (isWind(tile))   return `${tile.wind} wind`;
  if (isDragon(tile)) return `${tile.dragon} dragon`;
  return 'bonus tile';
}

// ---------------------------------------------------------------------------
// Seat rotation (Todo A -- "East stays East on a win", online follow-on)
// ---------------------------------------------------------------------------

/**
 * Wind cycle for prevailing-wind advancement. Online is always a 4-seat table
 * (AI fills any seat with no connected human), so this never needs a
 * player-count parameter the way App.tsx's local nextWind() does.
 */
const WIND_CYCLE: readonly Wind[] = ['east', 'south', 'west', 'north'];

function nextWind(w: Wind): Wind {
  const i = WIND_CYCLE.indexOf(w);
  return WIND_CYCLE[(i + 1) % WIND_CYCLE.length] ?? 'east';
}

/**
 * Diffs the previous state against the next one and returns the event lines to
 * show in the sidebar. Called from broadcastState after every dispatch, so
 * `prev` is always the immediately preceding state -- no intermediate state is
 * ever skipped (unlike the old client-side diff, which lost events whenever
 * React batched several game_state messages into one render).
 *
 * Detected events:
 *   - a discard (pool grew by one);
 *   - a claimed meld pung/kong/chow (a player's meld count grew);
 *   - an added kong (an existing pung promoted to an open kong in place);
 *   - the end of the hand (a win or a wall-exhaustion draw).
 */
function computeEvents(prev: GameState | null, next: GameState): string[] {
  if (!prev) return [];
  const out: string[] = [];

  // New discard: the pool grew by exactly one tile. After a DISCARD the phase
  // is CLAIM_WINDOW with currentSeat = the discarder (claiming a tile shrinks
  // the pool instead, so this never misfires on a claim).
  if (next.discardPool.length === prev.discardPool.length + 1) {
    const tile = next.discardPool[next.discardPool.length - 1];
    const seat = next.phase === 'CLAIM_WINDOW' ? next.currentSeat : prev.currentSeat;
    const player = next.players[seat];
    if (player && tile) out.push(`${player.name} discarded the ${tileName(tile)}`);
  }

  // New claimed meld (pung / kong / chow): a player's meld count grew. The
  // claimed tile is appended last by the engine's resolve helpers, so name it
  // from the meld itself.
  next.players.forEach((player, i) => {
    const prevPlayer = prev.players[i];
    if (!prevPlayer || player.melds.length <= prevPlayer.melds.length) return;
    const newMeld = player.melds[player.melds.length - 1];
    if (!newMeld) return;
    const tile = newMeld.tiles[newMeld.tiles.length - 1];
    if (!tile) return;
    const verb =
      newMeld.type === 'open_kong' || newMeld.type === 'concealed_kong' ? 'konged'
      : newMeld.type === 'pung' ? 'punged'
      : 'chowed';
    out.push(`${player.name} ${verb} the ${tileName(tile)}`);
  });

  next.falseClaimers?.forEach(seat => {
    if (prev.falseClaimers?.includes(seat)) return;
    out.push(`${next.players[seat]?.name} made a false claim and cannot go Mah Jong this deal`);
  });

  // Added kong: an existing pung was promoted to an open kong in place, so the
  // meld count stays the same and the loop above does not catch it.
  next.players.forEach((player, i) => {
    const prevPlayer = prev.players[i];
    if (!prevPlayer) return;
    player.melds.forEach((meld, mi) => {
      const prevMeld = prevPlayer.melds[mi];
      if (prevMeld?.type === 'pung' && meld.type === 'open_kong') {
        const tile = meld.tiles[meld.tiles.length - 1];
        if (tile) out.push(`${player.name} added a kong of ${tileName(tile)}s`);
      }
    });
  });

  // Hand over: a win or a wall-exhaustion draw.
  if (next.phase === 'HAND_OVER' && prev.phase !== 'HAND_OVER') {
    const hr = next.handResult;
    if (hr?.reason === 'draw') {
      out.push('Wall exhausted -- no winner this hand.');
    } else if (hr && hr.winnerSeat !== null) {
      const winner = next.players[hr.winnerSeat];
      if (winner) out.push(`${winner.name} declared Mah Jong!`);
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// Per-seat state filtering
// ---------------------------------------------------------------------------

/**
 * A face-down placeholder tile. The Board renders it face-down regardless of
 * tile identity, so the wind value is arbitrary -- only the count and the fake
 * unique ID matter.
 */
function placeholder(idx: number): Tile {
  return {
    category: 'wind',
    wind: 'east',
    id:   `__hid_${idx}` as unknown as TileId,
  };
}

/**
 * Returns a copy of `state` safe to send to the client at `revealSeat`.
 *
 *  - `revealSeat`'s own concealed tiles are sent in full.
 *  - At HAND_OVER every seat's tiles are sent in full: all hands are shown.
 *  - Every other seat's concealed tiles are replaced with placeholder tiles of
 *    the same count (Board renders them face-down).
 *  - The private discardLog is stripped entirely.
 */
function filterStateForSeat(state: GameState, revealSeat: number, revealAll = false): GameState {
  const isHandOver = state.phase === 'HAND_OVER';

  return {
    ...state,
    discardLog: [],
    players: state.players.map((p, i) => {
      // `revealAll` (testing/debug aid, 2026-07-09): set per-socket via the
      // set_reveal_all client event -- see revealAllFlags in
      // startGameSession. Off by default; lets a player watching mostly-AI
      // seats see every real hand while testing/tuning the AI, at the cost
      // of spoiling hidden information for whoever turns it on.
      if (revealAll)                      return p;
      if (i === revealSeat)               return p;  // own seat: full tiles
      if (isHandOver)                     return p;  // hand over: everyone revealed
      return { ...p, concealed: p.concealed.map((_, idx) => placeholder(idx)) };
    }),
  };
}

// ---------------------------------------------------------------------------
// Authoritative hand scoring (Finding 3 fix, 2026-07-02)
// ---------------------------------------------------------------------------

/**
 * Computes the HAND_OVER score for `state` -- which MUST be the raw, unfiltered
 * final state (i.e. before filterStateForSeat is applied to it) -- and folds it
 * into `runningTotals` (mutated in place, one entry per seat).
 *
 * This mirrors the logic that used to live in App.tsx's online HAND_OVER
 * effect, with one crucial difference: because the server always holds every
 * player's real concealed tiles, every player's contribution (not just the
 * winner's and the caller's own) is scored from real data here. Every client
 * receives this exact payload, so `runningTotals` can never diverge between
 * clients again -- see HandScorePayload's docstring in protocol.ts.
 */
function computeHandScore(state: GameState, runningTotals: number[]): HandScorePayload {
  const hr = state.handResult;

  // Every player's real concealed tiles are available here (unfiltered state),
  // so every hand is scored and shown the same way for everyone.
  const hands: HandScorePayload['hands'] = state.players.map(p => ({
    name:       p.name,
    seat:       p.seat,
    seatWind:   p.seatWind,
    concealed:  p.concealed,
    melds:      p.melds,
    bonusTiles: p.bonusTiles,
    score: scoreExposedMelds(p.melds, p.bonusTiles, undefined, p.seatWind, p.concealed, state.prevailingWind),
  }));

  if (!hr || hr.reason === 'draw') {
    // A draw settles nothing, under either paying system.
    return {
      winnerName: null,
      result: null,
      winnerSeat: null,
      hands,
      winnerHand: null,
      runningTotals: [...runningTotals],
      settlement: null,
    };
  }

  let result: ScoreResult | null = null;

  if (hr.winnerSeat !== null && hr.winningTile) {
    const winner = state.players[hr.winnerSeat];
    if (winner) {
      const concealed = hr.selfDraw
        ? winner.concealed
        : [...winner.concealed, hr.winningTile];

      const winContext: WinContext = {
        source: hr.winSource ?? 'self-draw-wall',
        isLastWallTile: hr.isLastWallTile ?? false,
      };

      try {
        result = scoreWinningHand({
          concealed,
          declaredMelds:  winner.melds,
          bonusTiles:     winner.bonusTiles,
          winningTile:    hr.winningTile,
          winContext,
          seatWind:       winner.seatWind,
          prevailingWind: state.prevailingWind,
          seat:           winner.seat,
          gameConfig:     state.config,
          wonByDiscard:   !hr.selfDraw,
          robbingKong:    hr.robbedKong ?? false,
          openingHand:    hr.openingHand ?? false,
          firstDiscard:   hr.firstDiscard ?? false,
          lastDiscard:    hr.lastDiscard ?? false,
        });
      } catch (err) {
        console.error('Server-side scoring error:', err);
      }
    }
  }

  const winnerPlayer = hr.winnerSeat !== null ? state.players[hr.winnerSeat] : null;
  const winnerHand: HandScorePayload['winnerHand'] = winnerPlayer
    ? {
        concealed: hr.selfDraw
          ? winnerPlayer.concealed
          : hr.winningTile
            ? [...winnerPlayer.concealed, hr.winningTile]
            : winnerPlayer.concealed,
        melds:         winnerPlayer.melds,
        bonusTiles:    winnerPlayer.bonusTiles,
        winningTileId: hr.winningTile?.id ?? null,
      }
    : null;

  // Each seat's hand score for this hand. Identical under both paying systems
  // -- `payingSystem` decides how these move between players, not how they are
  // earned. Extracted from the running-total loop so settleScores can take it.
  //
  // Bonus tiles (2026-07-10): both totals already include each player's own
  // flower/season points, so nothing is added for them here.
  const handScores = state.players.map((_p, i) => {
    const handPts = i === hr.winnerSeat && result ? result.total : 0;
    const meldPts = i !== hr.winnerSeat ? (hands[i]?.score.total ?? 0) : 0;
    return handPts + meldPts;
  });

  // Todo F. 'pool' (default): every seat banks its own hand score, as before.
  // 'traditional': nobody banks anything directly -- the losers pay the winner
  // and settle differences among themselves, East doubling throughout, and the
  // resulting net deltas (which sum to zero) move the running totals instead.
  let settlement: HandScorePayload['settlement'] = null;

  if (state.config.payingSystem === 'traditional' && hr.winnerSeat !== null) {
    try {
      settlement = settleScores({
        handScores,
        winnerSeat:  hr.winnerSeat,
        playerCount: state.config.playerCount,
      });
    } catch (err) {
      // settleScores throws only on a broken invariant (deltas not summing to
      // zero, winnerSeat out of range). Fall back to pool scoring rather than
      // killing the session; the score panel then simply shows no settlement.
      console.error('Settlement error, falling back to pool scoring:', err);
      settlement = null;
    }
  }

  const deltas = settlement ? settlement.deltas : handScores;
  state.players.forEach((_p, i) => {
    runningTotals[i] = (runningTotals[i] ?? 0) + (deltas[i] ?? 0);
  });

  return {
    winnerName: hr.winnerSeat !== null ? (state.players[hr.winnerSeat]?.name ?? null) : null,
    result,
    winnerSeat: hr.winnerSeat,
    hands,
    winnerHand,
    runningTotals: [...runningTotals],
    settlement,
  };
}

// ---------------------------------------------------------------------------
// Untrusted-action validation (the server trust boundary)
// ---------------------------------------------------------------------------

/**
 * Returns true if `action` is a legal move for `seat` given `state`.
 *
 * This is the server's trust boundary. In local pass-and-play the UI only ever
 * constructs legal actions, so the engine deliberately defers full win
 * validation for ordinary claims (Module 1.7) and trusts the caller. Online,
 * the payload arrives over a socket and must not be trusted: a malformed or
 * illegal action would otherwise be dispatched, either ending the hand
 * illegally (an unchecked win) or throwing inside GameRunner and tearing down
 * the whole session for everyone.
 *
 * Two layers:
 *  1. Explicit win validation. The engine's dispatch accepts DECLARE_WIN and a
 *     CLAIM_WINDOW 'win' without checking the hand actually wins, so we run
 *     isWinningHand (Module 1.7) here. (ROBBING_KONG wins are already checked
 *     inside dispatch, but re-checking is harmless.)
 *  2. Structural validation by dry-run dispatch. dispatch is a pure function --
 *     it returns a new state and never mutates its input -- so calling it here
 *     and discarding the result is a safe trial that mirrors exactly what
 *     GameRunner will do. If it throws, the action is illegal (wrong phase,
 *     wrong seat, tile not held, already responded, bad chow, and so on).
 */
export function isActionValid(state: GameState, seat: SeatIndex, action: Action): boolean {
  const player = state.players[seat];
  if (!player) return false;

  // Ownership: a client may only act for its own seat, and only for the action
  // types a human ever sends. The engine's turn actions run on currentSeat and
  // do not carry a sender, so we bind them to the sender here; BEGIN_TURN and
  // DRAW_REPLACEMENT are engine-internal and must never arrive from a socket.
  switch (action.type) {
    case 'DISCARD':
    case 'DECLARE_CONCEALED_KONG':
    case 'DECLARE_ADDED_KONG':
    case 'DECLARE_WIN':
      if (state.phase !== 'DISCARDING' || state.currentSeat !== seat) return false;
      break;
    case 'CLAIM_RESPONSE':
      if (action.seat !== seat) return false;
      break;
    default:
      return false;
  }

  // Layer 1: wins the engine does not otherwise validate.
  if (action.type === 'DECLARE_WIN') {
    if (!isWinningHand(player.concealed, player.melds, state.config)) return false;
  }
  if (action.type === 'CLAIM_RESPONSE' && action.decision.type === 'win') {
    let winTile: Tile | undefined;
    if (state.phase === 'CLAIM_WINDOW') {
      winTile = state.discardPool[state.discardPool.length - 1];
    } else if (state.phase === 'ROBBING_KONG') {
      winTile = state.robbingKong?.tile;
    }
    if (!winTile) return false;
    if (!isWinningHand([...player.concealed, winTile], player.melds, state.config)) return false;
  }

  // Layer 2: everything else -- let the engine be the judge, without side effects.
  try {
    dispatch(state, action);
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Claims
// ---------------------------------------------------------------------------

/** Is there any valid claim for `seat` in the open window? */
function hasValidClaim(state: GameState, seat: SeatIndex): boolean {
  const player = state.players[seat];
  if (!player) return false;
  const robbing = state.phase === 'ROBBING_KONG';
  const tile = robbing ? state.robbingKong?.tile : state.discardPool[state.discardPool.length - 1];
  if (!tile) return false;
  if (!isBarred(state, seat)
    && isWinningHand([...player.concealed, tile], player.melds, state.config)) return true;
  if (robbing) return false;
  const next = (state.currentSeat + 1) % state.config.playerCount;
  return canPung(player.concealed, tile) || canKong(player.concealed, tile)
    || (seat === next && canChow(player.concealed, tile));
}

/**
 * A computer player's decision, held back a moment if it is a claim so the
 * hand does not stop the instant the tile lands.
 */
async function aiClaim(
  ai: HeuristicController, state: GameState, seat: SeatIndex,
): Promise<ClaimDecision> {
  let decision = await ai.getClaimDecision(state, seat);
  if (decision.type === 'win' && isBarred(state, seat)) decision = { type: 'pass' };
  if (decision.type !== 'pass') {
    await new Promise(resolve =>
      setTimeout(resolve, REACH_MS.aiClaim + Math.random() * REACH_MS.aiSpread));
  }
  return decision;
}

// ---------------------------------------------------------------------------
// FallbackController -- human seat with AI fallback on disconnect (Module 3.4)
// ---------------------------------------------------------------------------

/**
 * Implements PlayerController for a human seat with two resilience features:
 *
 *  1. Disconnect fallback: if the socket drops mid-turn, the AI resolves the
 *     pending decision immediately so the hand can continue; subsequent turns
 *     also fall back to AI until the player reconnects.
 *  2. Reconnect: attachSocket() wires (or rewires) a socket. After reconnect,
 *     future decision points wait for the human again.
 *
 * There is NO turn timeout: while the socket is connected, a decision promise
 * stays unresolved until the human actually sends the action, so the game never
 * advances on behalf of a present-but-idle player (Adam's rule, 2026-06-21).
 *
 * Exception -- ROBBING_KONG auto-pass: when the player cannot win by robbing
 * the kong tile, the server resolves with 'pass' immediately without waiting
 * for a socket event.  The client's ActionBar returns null in this case (it
 * only shows when canRob is true), so no CLAIM_RESPONSE would ever arrive and
 * the game would deadlock otherwise.
 *
 * One instance per human seat; it persists for the full session (across hands).
 */
class FallbackController implements PlayerController {
  // Not readonly: updateSeat() rebuilds this whenever the identity this
  // controller belongs to rotates to a different physical seat between
  // hands (Todo A), so the disconnect-fallback AI always assesses the
  // correct seat's hand -- HeuristicController's internal assessment keys
  // off the seat it was constructed with, not the seat argument passed to
  // getDiscardAction/getClaimDecision at call time.
  private ai: HeuristicController;
  private socket: TypedSocket | null = null;

  private pendingDiscard: {
    resolve: (a: DiscardAction) => void;
    state: GameState; seat: SeatIndex;
  } | null = null;

  private pendingClaim: {
    resolve: (d: ClaimDecision) => void;
    state: GameState; seat: SeatIndex;
  } | null = null;

  constructor(
    /**
     * The fixed roster slot (identity) this controller belongs to for the
     * whole session -- NOT the physical seat, which now rotates hand to hand
     * (Todo A). Used only as the initial fallback-AI seat; updateSeat() keeps
     * it current thereafter.
     */
    identity: SeatIndex,
    /**
     * Called when a socket sends an illegal action, so the offending client can
     * be re-synced with a fresh authoritative snapshot instead of the action
     * being dispatched (which would end the hand illegally or crash the session).
     */
    private readonly resync: (socket: TypedSocket, state: GameState, seat: SeatIndex) => void = () => {},
    /** The clock on claim windows, shared with the game runner. */
    private readonly gate: ClaimGate = new ClaimGate(),
  ) {
    this.ai = new HeuristicController(identity);
  }

  /**
   * Re-point the disconnect-fallback AI at this identity's CURRENT physical
   * seat. Called once per hand (before the hand starts) from startGameSession's
   * rotation logic, mirroring App.tsx's local buildAiControllers, which also
   * rebuilds a fresh HeuristicController per seat every hand.
   */
  updateSeat(seat: SeatIndex): void {
    this.ai = new HeuristicController(seat);
  }

  /**
   * Wire up (or rewire) a socket. Safe to call mid-hand on reconnect:
   * the old socket's listeners are removed and the new socket takes over.
   * Any in-flight promise from a previous disconnect will have already been
   * resolved via AI, so there is no pending work to transfer.
   */
  attachSocket(socket: TypedSocket): void {
    // Remove listeners from the previous socket if any.
    this.socket?.removeAllListeners('game_action');
    this.socket = socket;

    socket.on('game_action', (payload: GameActionPayload) => {
      if (
        payload.type === 'DISCARD' ||
        payload.type === 'DECLARE_WIN' ||
        payload.type === 'DECLARE_ADDED_KONG' ||
        payload.type === 'DECLARE_CONCEALED_KONG'
      ) {
        if (!this.pendingDiscard) return;
        const { resolve, state, seat } = this.pendingDiscard;
        const action = payload as DiscardAction;
        if (!isActionValid(state, seat, action)) {
          // Illegal payload: re-sync this client and keep waiting for a legal
          // move. Never dispatch it -- that would crash or corrupt the hand.
          this.resync(socket, state, seat);
          return;
        }
        this.pendingDiscard = null;
        resolve(action);
      } else if (payload.type === 'CLAIM_INTENT') {
        // Too late means no freeze; the resync shows the hand already home.
        if (this.pendingClaim && !this.gate.freeze(this.pendingClaim.seat)) {
          this.resync(socket, this.pendingClaim.state, this.pendingClaim.seat);
        }
      } else if (payload.type === 'CLAIM_CANCEL') {
        const pending = this.pendingClaim;
        if (pending && pending.state.config.assistedClaims !== false) this.gate.thaw(pending.seat);
      } else if (payload.type === 'CLAIM_RESPONSE') {
        if (!this.pendingClaim) return;
        const { state, seat } = this.pendingClaim;
        let decision = payload.decision;
        // Without assistance, backing out after pressing Claim is a false claim.
        if (decision.type === 'pass' && state.config.assistedClaims === false
          && this.gate.view()?.choosing.includes(seat)) {
          decision = { type: 'false' };
        }
        const action: Action = { type: 'CLAIM_RESPONSE', seat, decision };
        if (!isActionValid(state, seat, action)) {
          if (state.config.assistedClaims !== false) {
            this.resync(socket, state, seat);
            return;
          }
          decision = { type: 'false' };
        }
        this.answerClaim(decision);
      }
    });

    socket.once('disconnect', () => {
      // Guard: if attachSocket was called again before this fires, ignore.
      if (this.socket !== socket) return;
      this.socket = null;
      socket.removeAllListeners('game_action');
      this.resolveViaAI();
    });
  }

  /** Hand the pending claim its answer and let the clock know. */
  private answerClaim(decision: ClaimDecision): void {
    if (!this.pendingClaim) return;
    const { resolve, seat } = this.pendingClaim;
    this.pendingClaim = null;
    resolve(decision);
    this.gate.answer(seat, decision.type !== 'pass' && decision.type !== 'false');
  }

  /** Resolve any in-flight promise via the AI controller (used on disconnect). */
  private resolveViaAI(): void {
    if (this.pendingDiscard) {
      const { resolve, state, seat } = this.pendingDiscard;
      this.pendingDiscard = null;
      void this.ai.getDiscardAction(state, seat).then(resolve);
    }
    if (this.pendingClaim) {
      const { resolve, state, seat } = this.pendingClaim;
      this.pendingClaim = null;
      this.gate.answer(seat, false);
      void aiClaim(this.ai, state, seat).then(resolve);
    }
  }

  /**
   * A connected person presses Deal, but only when they have a claim to weigh it
   * against (Claim is then shown beside it). With no claim to make, or no one
   * connected, the hand goes out on its own. Without assisted claiming Claim is
   * always shown, so Deal is too.
   */
  dealsByHand(state: GameState, seat: SeatIndex): boolean {
    return this.socket !== null
      && (state.config.assistedClaims === false || hasValidClaim(state, seat));
  }

  getDiscardAction(state: GameState, seat: SeatIndex): Promise<DiscardAction> {
    // No socket connected: resolve immediately via AI.
    if (!this.socket) {
      return this.ai.getDiscardAction(state, seat);
    }
    // Connected: wait for the human indefinitely. The promise resolves only
    // when the player sends a discard action (or, if they disconnect first,
    // via resolveViaAI). There is no timeout.
    return new Promise(resolve => {
      this.pendingDiscard = { resolve, state, seat };
    });
  }

  getClaimDecision(state: GameState, seat: SeatIndex): Promise<ClaimDecision> {
    // No socket connected: decide via AI.
    if (!this.socket) return aiClaim(this.ai, state, seat);
    // With assisted claiming there is no button to press, so nothing to wait
    // for, unless the hand is theirs to send. Without it everyone is waited
    // for, as long as the hand is out.
    if (state.config.assistedClaims !== false && !hasValidClaim(state, seat)
      && !this.gate.holds(seat)) {
      return Promise.resolve({ type: 'pass' });
    }
    return new Promise(resolve => {
      const pending = { resolve, state, seat };
      this.pendingClaim = pending;
      // The hand got home before they pressed Claim.
      void this.gate.wait(seat).then(() => {
        if (this.pendingClaim !== pending) return;
        this.pendingClaim = null;
        resolve({ type: 'pass' });
      });
    });
  }

  /** Remove all listeners and drop any pending decisions. Call at session end. */
  cleanup(): void {
    this.socket?.removeAllListeners('game_action');
    this.pendingDiscard = null;
    this.pendingClaim   = null;
    this.socket         = null;
  }
}

// ---------------------------------------------------------------------------
// Game session
// ---------------------------------------------------------------------------

/**
 * Runs back-to-back hands for the current session.
 *
 * Resolves when the creator disconnects (between hands) or the server state
 * leaves 'in-progress'.
 */
export async function startGameSession(
  io: TypedServer,
  serverState: ServerState,
): Promise<void> {
  const { seats } = serverState;

  // Hand-config options for this whole session, taken from what the creator
  // submitted in creator_config (Module 3.2 fix, 2026-07-02). Previously this
  // was a module-level constant hardcoded to `{ ...DEFAULT_CONFIG, deadWall:
  // false }`, so the online lobby had no way to turn on the dead wall,
  // knitting/crocheting, or hard-mode discards -- the creator_config screen
  // never asked, and even if it had, the server ignored the answer. See
  // Decisions Log 2026-07-02.
  const handConfig: GameConfig = {
    ...DEFAULT_CONFIG,
    deadWall:        serverState.deadWall,
    knittingEnabled: serverState.knittingEnabled,
    discardsVisible: serverState.discardsVisible,
    payingSystem:    serverState.payingSystem,
    assistedClaims:  serverState.assistedClaims,
  };

  // -------------------------------------------------------------------------
  // Identity vs. physical seat (Todo A online follow-on, 2026-07-02)
  //
  // `seats` (ConnectedSeat[]) assigns each human a fixed IDENTITY (roster
  // slot) at lobby time -- creator = 0, joiners in join order -- and that
  // never changes for the rest of the session. AI take whichever identities
  // 0..3 have no connected human.
  //
  // The PHYSICAL seat (0=East..3=North, i.e. the index into GameState.players
  // and into GameRunner's positional controllers array) is a SEPARATE, and
  // now per-hand, thing: `seatAssignment[physicalSeat] = identity` tracks who
  // currently sits where, and rotates between hands exactly like App.tsx's
  // local seatAssignmentRef (East stays East on a win or a draw; otherwise
  // every identity moves one seat anticlockwise). This mirrors the local fix
  // for Todo A/issue 3 (2026-07-02) -- see DESIGN.md -- which was previously
  // local-only because the server had no equivalent state.
  // -------------------------------------------------------------------------

  let seatAssignment: number[] = [0, 1, 2, 3];
  let roundWind: Wind = 'east';
  let dealerChangeCount = 0;
  // Hands dealt so far this session, shown (plus one) in the score box.
  let handNumber = 0;
  // The just-finished hand's result, used to decide whether East retains the
  // dealer for the next hand. Null before hand 1 (no rotation happens then).
  let previousHandResult: HandResult | null = null;
  // Inverse of seatAssignment, recomputed whenever seatAssignment changes.
  // Read by broadcastState/reconnectHandler (both can fire mid-hand) to turn
  // an identity into "which physical seat are they sitting in right now".
  let currentSeatOfIdentity = new Map<number, number>([[0, 0], [1, 1], [2, 2], [3, 3]]);

  // One FallbackController per human IDENTITY (not physical seat -- the
  // socket/reconnect state must survive rotation), AI for the rest. Built
  // once for the whole session; updateSeat() keeps each FallbackController's
  // internal fallback AI pointed at the right physical seat every hand.
  const fallbackControllers = new Map<number, FallbackController>();
  const humanSockets        = new Map<number, TypedSocket>();

  // Per-identity "reveal all hands" toggle (testing/debug aid, 2026-07-09):
  // set via the set_reveal_all client event, off by default. Scoped to the
  // toggling identity's own broadcasts only -- see filterStateForSeat.
  const revealAllFlags = new Map<number, boolean>();

  // This hand's AI controllers by physical seat, so "reveal all hands" can
  // also say what each one is aiming for.
  let aiBySeat = new Map<number, HeuristicController>();

  /** One line naming each AI seat's current aim, or null if there is none. */
  function aiAims(state: GameState): string | null {
    const aims = [...aiBySeat].map(([seat, ai]) => {
      const plan = ai.peekPlan(state);
      const aim  = plan.special ? plan.special.name
        : plan.mode === 'dirty' ? 'mixed hand'
        : `${plan.targetSuit}`;
      return `${state.players[seat]?.name}: ${aim}`;
    });
    return aims.length > 0 ? `Aiming for -- ${aims.join('; ')}.` : null;
  }

  // Attaches (or re-attaches, on reconnect) the set_reveal_all listener for
  // one human identity's socket, and immediately re-sends that socket's
  // current view so the toggle takes effect without waiting for the next
  // engine dispatch.
  function attachRevealAllListener(socket: TypedSocket, identity: number): void {
    socket.removeAllListeners('set_reveal_all');
    socket.on('set_reveal_all', ({ revealAll }: { revealAll: boolean }) => {
      revealAllFlags.set(identity, revealAll);
      if (lastKnownState) {
        const seat = currentSeatOfIdentity.get(identity) ?? identity;
        socket.emit('game_state', filterStateForSeat(withReach(lastKnownState), seat, revealAll));
        const aims = revealAll ? aiAims(lastKnownState) : null;
        if (aims) socket.emit('game_event', aims);
      }
    });
  }

  // Re-sync a client that sent an illegal action with a fresh snapshot, so it
  // corrects its local state instead of the bad action being dispatched.
  // `seat` here is always the physical seat GameRunner called the controller
  // with, captured at the pending-decision call site -- already correct
  // regardless of rotation, no translation needed.
  // The clock on claim windows. Each change is re-sent so screens follow it.
  const gate = new ClaimGate(() => {
    if (lastKnownState) broadcastState(lastKnownState);
  });

  const resync = (socket: TypedSocket, state: GameState, seat: SeatIndex): void => {
    const identity = seatAssignment[seat] ?? seat;
    const latest = withReach(lastKnownState ?? state);
    socket.emit('game_state', filterStateForSeat(latest, seat, revealAllFlags.get(identity) ?? false));
  };

  for (let identity = 0; identity < 4; identity++) {
    const humanSeat = seats.find(s => s.seat === identity);
    if (humanSeat) {
      const raw = io.sockets.sockets.get(humanSeat.socketId);
      if (raw) {
        const socket = raw as unknown as TypedSocket;
        const ctrl   = new FallbackController(identity as SeatIndex, resync, gate);
        ctrl.attachSocket(socket);
        fallbackControllers.set(identity, ctrl);
        humanSockets.set(identity, socket);
        attachRevealAllListener(socket, identity);
        attachOpeningListeners(socket, identity);
        continue;
      }
    }
    // No connected human at this identity -- always AI. (Positional AI
    // controllers are built fresh per hand in the loop below, at whatever
    // physical seat this identity currently occupies.)
  }

  // --- The opening of each hand: dice, wall break and deal -----

  // Set while the server waits for a human to press "Throw dice".
  let pendingThrow: { identity: number; done: () => void } | null = null;

  // Per-socket listeners needed by the opening; re-attached on reconnect.
  function attachOpeningListeners(socket: TypedSocket, identity: number): void {
    socket.removeAllListeners('throw_dice');
    socket.removeAllListeners('request_state');
    const release = () => {
      if (pendingThrow?.identity === identity) pendingThrow.done();
    };
    socket.on('throw_dice', release);
    // A thrower who drops out has the dice thrown for them.
    socket.on('disconnect', () => {
      if (humanSockets.get(identity) === socket) release();
    });
    socket.on('request_state', () => {
      if (!lastKnownState) return;
      const seat = currentSeatOfIdentity.get(identity) ?? identity;
      socket.emit('game_state', filterStateForSeat(withReach(lastKnownState), seat, revealAllFlags.get(identity) ?? false));
    });
  }

  const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

  async function throwStage(state: GameState, round: 1 | 2, thrower: SeatIndex): Promise<Dice> {
    const identity = seatAssignment[thrower] ?? thrower;
    const human = humanSockets.get(identity)?.connected === true;
    const stage = { round, thrower, human };
    if (human) {
      const pressed = new Promise<void>(resolve => {
        pendingThrow = { identity, done: () => { pendingThrow = null; resolve(); } };
      });
      broadcastState({ ...state, opening: { ...stage, stage: 'throw' } });
      await pressed;
    } else {
      broadcastState({ ...state, opening: { ...stage, stage: 'throw' } });
      await pause(OPENING_MS.aiThrow);
    }
    const dice = throwDice();
    const name = state.players[thrower]?.name ?? 'East';
    const total = diceTotal(dice);
    emitEvent(round === 1
      ? `${name} threw ${total}: ${state.players[wallSeatFor(total)]?.name}'s wall`
      : `${name} threw ${total}: break at stack ${total}`);
    broadcastState({ ...state, opening: { ...stage, stage: 'rolled', dice } });
    await pause(OPENING_MS.rolled);
    return dice;
  }

  /** Runs the opening and returns the state play starts from. */
  async function runOpening(state: GameState): Promise<GameState> {
    const first = await throwStage(state, 1, 0);
    const wallSeat = wallSeatFor(diceTotal(first));
    const second = await throwStage(state, 2, wallSeat);
    const cut = { wallSeat, count: diceTotal(second) };
    const dealt: GameState = { ...state, wallCut: cut };
    broadcastState({
      ...dealt,
      opening: { stage: 'deal', round: 2, thrower: wallSeat, human: false },
    });
    await pause(dealDurationMs(state.wall.replacementsDrawn ?? 0));
    broadcastState(dealt);
    return dealt;
  }

  // Display name per identity, fixed for the whole session regardless of
  // which physical seat/wind that identity currently occupies.
  const namesByIdentity = Array.from({ length: 4 }, (_, identity) =>
    seats.find(s => s.seat === identity)?.name ?? `AI ${identity + 1}`,
  );

  // Authoritative running totals, one per seat, accumulated across every hand
  // of this session (Finding 3 fix). Clients no longer maintain their own copy.
  //
  // Starting stake (2026-07-10, Adam): traditional mode starts every seat at
  // TRADITIONAL_STARTING_STAKE (1000) rather than 0, so a lost hand doesn't
  // immediately go negative -- pool mode is unaffected (it starts at 0, as
  // before, since each seat only ever banks its own hand score there).
  const startingStake = handConfig.payingSystem === 'traditional' ? TRADITIONAL_STARTING_STAKE : 0;
  // Kept per player (identity), NOT per seat: seats rotate between hands, so a total held by seat
  // number would move to a different player at the next deal. computeHandScore works on a
  // seat-ordered copy for the hand just played and the result is written back by identity.
  const totalsByIdentity: number[] = [startingStake, startingStake, startingStake, startingStake];

  // Track the most recent state so reconnectors receive it immediately.
  let lastKnownState: GameState | null = null;
  // Track the most recent hand-score payload so a reconnector who dropped
  // between HAND_OVER and the next deal still sees the score panel.
  let lastScorePayload: HandScorePayload | null = null;
  // Previous state for authoritative event detection. Reset to null at the
  // start of each hand so event lines never bleed across the deal boundary.
  let prevEventState: GameState | null = null;

  /** Send a one-line event description to every connected human socket. */
  function emitEvent(message: string): void {
    for (const socket of humanSockets.values()) {
      socket.emit('game_event', message);
    }
  }

  /** `state` with the reaching hand as it is right now. */
  function withReach(state: GameState): GameState {
    const open = state.phase === 'CLAIM_WINDOW' || state.phase === 'ROBBING_KONG'
      || state.phase === 'CHECK_BONUS';
    return { ...state, reach: open ? gate.view() : undefined };
  }

  /** Emit a filtered snapshot to every connected human socket. */
  function broadcastState(state: GameState): void {
    lastKnownState = state;
    // Derive and send event lines BEFORE the state snapshot. This runs after
    // every single engine dispatch, so prevEventState is always the immediately
    // preceding state and no move is ever missed.
    for (const message of computeEvents(prevEventState, state)) emitEvent(message);
    prevEventState = state;
    for (const [identity, socket] of humanSockets) {
      const seat = currentSeatOfIdentity.get(identity) ?? identity;
      socket.emit('game_state', filterStateForSeat(withReach(state), seat, revealAllFlags.get(identity) ?? false));
    }
  }

  // Register the reconnect handler so lobby.ts can call it when a socket
  // sends reconnect_attempt during in-progress. The client always sends its
  // IDENTITY here (stored once in sessionStorage at lobby join and never
  // updated by rotation -- see OnlineLobby.tsx / App.tsx), so `seats.find`
  // and `fallbackControllers.get` below are unaffected by seat rotation;
  // only the physical seat sent back to the client needs translating.
  serverState.reconnectHandler = (socketId: string, identity: number, nameAttempt: string): boolean => {
    const ctrl     = fallbackControllers.get(identity);
    const expected = seats.find(s => s.seat === identity);
    if (!ctrl || !expected || expected.name !== nameAttempt) return false;

    const raw = io.sockets.sockets.get(socketId);
    if (!raw) return false;
    const socket = raw as unknown as TypedSocket;

    const seat = (currentSeatOfIdentity.get(identity) ?? identity) as SeatIndex;

    // Update socket map so future broadcasts reach the reconnected client.
    humanSockets.set(identity, socket);
    ctrl.attachSocket(socket);
    ctrl.updateSeat(seat);
    attachRevealAllListener(socket, identity);
    attachOpeningListeners(socket, identity);

    // If this is the creator, update the tracked socket ID so the between-hand
    // new_hand listener finds the right socket.
    if (identity === 0) {
      serverState.creatorSocketId = socketId;
    }

    // Re-send game_start so the client leaves the lobby view (and learns its
    // current physical seat for this hand), then send state.
    socket.emit('game_start', { seat, isCreator: identity === 0 });
    if (lastKnownState) {
      socket.emit('game_state', filterStateForSeat(withReach(lastKnownState), seat, revealAllFlags.get(identity) ?? false));
      // If they dropped between HAND_OVER and the next deal, the score panel
      // needs the last hand's payload too -- it is not re-derivable from
      // filterStateForSeat alone now that scoring lives only on the server.
      if (lastKnownState.phase === 'HAND_OVER' && lastScorePayload) {
        socket.emit('hand_score', lastScorePayload);
      }
    }
    return true;
  };

  try {
    // Run hands in a loop until the session ends.
    while (serverState.phase === 'in-progress') {
      // ---------------------------------------------------------------------
      // Todo A: rotate seats anticlockwise (the identity at physical seat 1
      // becomes the new seat 0/East, etc.) unless the just-finished hand was
      // won by the current East, or ended in a draw -- both retain the
      // dealer. No rotation before hand 1 (previousHandResult is null).
      // Exactly mirrors App.tsx's local startNewHand.
      // ---------------------------------------------------------------------
      const eastRetains =
        previousHandResult === null ||
        previousHandResult.reason === 'draw' ||
        (previousHandResult.reason === 'win' && previousHandResult.winnerSeat === 0);

      if (!eastRetains) {
        const prev = seatAssignment;
        seatAssignment = prev.map((_, i) => prev[(i + 1) % prev.length] ?? i);
        dealerChangeCount += 1;
        if (dealerChangeCount >= 4) {
          roundWind = nextWind(roundWind);
          dealerChangeCount = 0;
        }
      }

      currentSeatOfIdentity = new Map(seatAssignment.map((identity, seat) => [identity, seat]));

      // Build this hand's positional controllers + names from the current
      // seat assignment, and tell every connected human their (possibly new)
      // physical seat before dealing -- App.tsx's online listener updates
      // its local `onlineGameInfo.seat`/`isCreator` on receipt.
      const controllers: PlayerController[] = new Array(4);
      const names: string[] = new Array(4);
      aiBySeat = new Map();
      for (let seat = 0; seat < 4; seat++) {
        const identity = seatAssignment[seat] ?? seat;
        names[seat] = namesByIdentity[identity] ?? `Player ${identity + 1}`;
        const fc = fallbackControllers.get(identity);
        if (fc) {
          fc.updateSeat(seat as SeatIndex);
          controllers[seat] = fc;
        } else {
          // Fresh AI controller every hand (strategy state resets), built at
          // this identity's current physical seat -- mirrors App.tsx's local
          // buildAiControllers.
          const ai = new HeuristicController(seat as SeatIndex);
          aiBySeat.set(seat, ai);
          controllers[seat] = {
            getDiscardAction: (state, s) => ai.getDiscardAction(state, s),
            getClaimDecision: (state, s) => aiClaim(ai, state, s),
          };
        }
      }
      for (const [identity, socket] of humanSockets) {
        const seat = currentSeatOfIdentity.get(identity) ?? identity;
        socket.emit('game_start', { seat, isCreator: identity === 0 });
      }

      const deal = buildWall(4, handConfig.deadWall ?? false);
      const initialState: GameState = {
        ...createGameState(handConfig, deal, names),
        // createGameState always initialises prevailingWind to 'east'; the
        // round wind persists across hands and advances once every seat has
        // held the dealer (a full circuit), same as App.tsx's local mode.
        prevailingWind: roundWind,
        handNumber: handNumber++,
      };

      // Fresh hand: do not carry event diffing across the deal boundary.
      prevEventState = null;
      const startState = await runOpening(initialState);

      const runner     = new GameRunner(startState, controllers, broadcastState, gate);
      const finalState = await runner.run();

      // Broadcast the HAND_OVER state (winner's tiles revealed for display).
      broadcastState(finalState);
      previousHandResult = finalState.handResult;

      // Score the hand server-side from the raw, unfiltered finalState (every
      // player's real concealed tiles), and send the identical payload to
      // every connected client -- this is the Finding 3 fix. Totals are kept per player
      // (`totalsByIdentity`), so they stay with the right player as seats rotate.
      const seatTotals = seatAssignment.map(identity => totalsByIdentity[identity] ?? startingStake);
      const scorePayload = computeHandScore(finalState, seatTotals);
      seatAssignment.forEach((identity, seat) => { totalsByIdentity[identity] = seatTotals[seat] ?? startingStake; });
      lastScorePayload = scorePayload;
      for (const socket of humanSockets.values()) {
        socket.emit('hand_score', scorePayload);
      }

      // Wait for the creator to request another hand (or disconnect).
      // Re-read from humanSockets so we pick up a reconnected creator socket.
      // The creator is always identity 0 -- fixed regardless of which
      // physical seat they currently occupy.
      const creatorSocket = humanSockets.get(0);
      // If the creator has no socket, or their socket already disconnected
      // mid-hand (in which case its 'disconnect' event has already fired and
      // will never fire again), end the session now. Waiting on a dead socket
      // would hang the loop between hands forever.
      if (!creatorSocket || !creatorSocket.connected) break;

      const shouldContinue = await new Promise<boolean>(resolve => {
        const cleanup = () => {
          creatorSocket.off('new_hand',   onNewHand);
          creatorSocket.off('disconnect', onDisconnect);
        };
        const onNewHand    = () => { cleanup(); resolve(true);  };
        const onDisconnect = () => { cleanup(); resolve(false); };
        creatorSocket.once('new_hand',   onNewHand);
        creatorSocket.once('disconnect', onDisconnect);
      });

      if (!shouldContinue) break;
    }
  } finally {
    // Always clear the reconnect handler and all per-seat listeners.
    serverState.reconnectHandler = null;
    gate.close();
    for (const ctrl of fallbackControllers.values()) ctrl.cleanup();
  }
}
