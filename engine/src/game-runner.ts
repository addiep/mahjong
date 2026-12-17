/**
 * Module 1.4b — Game Runner
 *
 * Drives the game loop for a single hand above the turn engine. Automatic
 * transitions are dispatched immediately; decision points delegate to a
 * PlayerController.
 *
 * CLAIM_WINDOW / ROBBING_KONG dispatch-as-resolved (bug fix, 2026-07-09):
 * gatherClaims used to await Promise.all() over every pending seat's
 * decision and only dispatch CLAIM_RESPONSE for any of them once ALL had
 * resolved. That's harmless for headless AI-vs-AI play (every controller
 * resolves near-instantly), but online a human seat can stay pending
 * indefinitely (FallbackController waits for a real socket click) -- so
 * the broadcast state stayed frozen at all-null responses the whole time,
 * even after the AI seats had already decided to pass. The client's
 * ActionBar picks the lowest-indexed still-null seat as "who needs to act",
 * so whenever that frozen state pointed at an AI seat instead of the human
 * (i.e. the human wasn't seated immediately next to the discarder), the
 * human saw no Pass button at all and the hand froze -- the human WAS the
 * one being waited on, they just had no way to know it. Fixed by dispatching
 * each CLAIM_RESPONSE the moment its controller resolves, so already-decided
 * seats show up immediately and the still-pending seat is always the real
 * bottleneck.
 *
 * Dependencies: game-state.ts, turn-engine.ts
 */

import { GameState, SeatIndex, ClaimDecision } from './game-state.js';
import { Action, DiscardAction, dispatch } from './turn-engine.js';
import { REACH_MS, type ClaimGate, type ReachSubject } from './claim-gate.js';

export interface PlayerController {
  /**
   * Called during DISCARDING. Returns a discard, a concealed or added kong, or
   * a self-draw win.
   */
  getDiscardAction(state: GameState, seat: SeatIndex): Promise<DiscardAction>;

  /**
   * Called during CLAIM_WINDOW and ROBBING_KONG for every eligible seat. During
   * ROBBING_KONG only { type: 'win' } or { type: 'pass' } are legal, and the
   * claimable tile is `state.robbingKong.tile`.
   */
  getClaimDecision(state: GameState, seat: SeatIndex): Promise<ClaimDecision>;

  /**
   * True if this seat sends its own hand out for the next tile, by pressing
   * Deal. Its claim decision then stays open until it does (answering 'pass')
   * or claims. A seat with nothing to choose between has the hand go on its own.
   */
  dealsByHand?(state: GameState, seat: SeatIndex): boolean;
}

export class GameRunner {
  private state:         GameState;
  private readonly controllers:   readonly PlayerController[];
  private readonly onStateChange: (state: GameState) => void;
  private stopped = false;
  /** The hand already fetched the loose tile while a robbed kong was on offer. */
  private fetched = false;

  constructor(
    initialState:  GameState,
    controllers:   readonly PlayerController[],
    onStateChange: (state: GameState) => void = () => {},
    /** Times claim windows. Without one (tests, simulator) they close at once. */
    private readonly gate?: ClaimGate,
  ) {
    if (controllers.length !== initialState.config.playerCount) {
      throw new Error(`GameRunner: expected ${initialState.config.playerCount} controllers, got ${controllers.length}`);
    }
    this.state         = initialState;
    this.controllers   = controllers;
    this.onStateChange = onStateChange;
  }

  getState(): GameState { return this.state; }

  async run(): Promise<GameState> {
    while (!this.stopped && this.state.phase !== 'HAND_OVER') {
      await this.step();
    }
    return this.state;
  }

  stop(): void { this.stopped = true; }

  private advance(action: Action): void {
    this.state = dispatch(this.state, action);
    this.onStateChange(this.state);
  }

  /**
   * Asks every pending seat (except `excludeSeat`) for its claim decision
   * concurrently, but -- unlike the old batch-then-apply version -- dispatches
   * each CLAIM_RESPONSE the instant its own promise resolves, rather than
   * waiting for every seat to answer first. `phaseAtStart` guards against
   * applying a now-stale decision after the window has already resolved from
   * another seat's response (e.g. a win came in before this seat replied) --
   * dispatching onto a state that has moved to a different phase would throw.
   */
  private async gatherClaims(excludeSeat: SeatIndex, alreadyResponded: ReadonlyArray<ClaimDecision | null>): Promise<void> {
    const snapshot      = this.state;
    const count         = snapshot.config.playerCount;
    const phaseAtStart  = this.state.phase;
    const tasks: Promise<void>[] = [];
    this.gate?.open(this.reachSubject());
    for (let i = 0; i < count; i++) {
      const seat = i as SeatIndex;
      if (seat === excludeSeat) continue;
      if (alreadyResponded[seat] !== null) continue;
      tasks.push(
        this.controllers[seat]!.getClaimDecision(snapshot, seat).then(async decision => {
          if (this.gate && decision.type !== 'pass' && decision.type !== 'false') this.gate.claimed();
          // The last answer resolves the window, so it waits for the hand.
          if (this.gate && this.unanswered() === 1) {
            await this.gate.settle();
            if (this.stopped) return;
          }
          if (this.state.phase !== phaseAtStart) return; // window already resolved by another seat
          this.advance({ type: 'CLAIM_RESPONSE', seat, decision });
        }),
      );
    }
    await Promise.all(tasks);
    this.gate?.close();
  }

  private unanswered(): number {
    const window = this.state.phase === 'ROBBING_KONG' ? this.state.robbingKong : this.state.claimWindow;
    return window?.responses.filter(r => r === null).length ?? 0;
  }

  /** Whose hand reaches out, and for what. */
  private reachSubject(): ReachSubject {
    const { phase, currentSeat, config, wall } = this.state;
    // A kong is followed by its own maker taking a loose tile.
    if (phase === 'ROBBING_KONG') return { seat: currentSeat, source: 'loose' };
    const seat = ((currentSeat + 1) % config.playerCount) as SeatIndex;
    const source = wall.live.length > 0 ? 'wall' : 'none';
    return {
      seat,
      source,
      byHand: source === 'wall' && this.controllers[seat]!.dealsByHand?.(this.state, seat) === true,
    };
  }

  /** Shows the hand fetching a loose tile, after a kong, flower or season. */
  private async fetchLooseTile(): Promise<void> {
    const { currentSeat, wall } = this.state;
    if (!this.gate || (wall.dead.length === 0 && wall.live.length === 0)) return;
    this.gate.open({ seat: currentSeat, source: 'loose', ms: REACH_MS.fetch });
    await this.gate.settle();
    this.gate.close();
  }

  private async step(): Promise<void> {
    switch (this.state.phase) {
      case 'DRAWING': {
        this.advance({ type: 'BEGIN_TURN' });
        break;
      }
      case 'CHECK_BONUS': {
        if (this.fetched) this.fetched = false;
        else await this.fetchLooseTile();
        if (this.stopped) break;
        this.advance({ type: 'DRAW_REPLACEMENT' });
        break;
      }
      case 'DISCARDING': {
        const seat     = this.state.currentSeat;
        const decision = await this.controllers[seat]!.getDiscardAction(this.state, seat);
        this.advance(decision as Action);
        break;
      }
      case 'CLAIM_WINDOW': {
        const cw = this.state.claimWindow!;
        await this.gatherClaims(this.state.currentSeat, cw.responses);
        break;
      }
      case 'ROBBING_KONG': {
        const rk = this.state.robbingKong!;
        await this.gatherClaims(rk.melderSeat, rk.responses);
        this.fetched = this.gate !== undefined && this.getState().phase === 'CHECK_BONUS';
        break;
      }
      case 'HAND_OVER': {
        break;
      }
    }
  }
}
