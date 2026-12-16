/**
 * The clock on a claim window (and on robbing the kong): the time it takes the
 * reaching hand to fetch the next tile. A discard can be claimed until the hand
 * gets home. Pressing Claim stops the hand while the player chooses; once a
 * claim is in, the hand goes back empty and the others have until it is home.
 *
 * The server owns this; every screen only draws what `view()` says.
 */

import type { ReachStage, SeatIndex } from './game-state.js';

export const REACH_MS = {
  /** Out and back: at least this... */
  min:      5000,
  /** ...plus a random add-on of up to this. */
  spread:   2000,
  /** Allowance for a click that was on its way when the hand got home. */
  grace:    250,
  /** Fetching a loose tile, which nobody can claim. */
  fetch:    2600,
  /** Shortest empty-handed return, so it can be seen. */
  withdraw: 600,
  /** A computer player's pause before it claims: at least this... */
  aiClaim:  800,
  /** ...plus up to this. Stays under `min`. */
  aiSpread: 1500,
} as const;

/** What the hand is doing, and for whom. */
export interface ReachSubject {
  readonly seat:   SeatIndex;
  readonly source: ReachStage['source'];
  /** The hand waits for this seat to send it (their Deal button). */
  readonly byHand?: boolean;
  /** A fixed length, in place of the random one. */
  readonly ms?: number;
}

export class ClaimGate {
  private subject: ReachSubject | null = null;
  private id = 0;
  private total = 0;
  /** Time used before the current run; the clock stops while anyone chooses. */
  private used = 0;
  private since = 0;
  private claimIn = false;
  /** Not started: waiting for the seat's own answer. */
  private held = false;
  private expired = false;
  private readonly choosing = new Set<SeatIndex>();
  private readonly waiting = new Map<SeatIndex, () => void>();
  private settlers: (() => void)[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** When an empty-handed return ends. */
  private withdrawUntil = 0;

  constructor(
    private readonly onChange: () => void = () => {},
    private readonly random: () => number = Math.random,
  ) {}

  open(subject: ReachSubject): void {
    this.close();
    this.subject = subject;
    this.id += 1;
    this.total = subject.ms ?? Math.round(REACH_MS.min + this.random() * REACH_MS.spread);
    this.held = subject.byHand === true;
    this.used = 0;
    this.since = Date.now();
    this.claimIn = false;
    this.expired = false;
    this.withdrawUntil = 0;
    this.arm();
    this.onChange();
  }

  /** True while the hand is waiting for `seat` to send it. */
  holds(seat: SeatIndex): boolean {
    return this.held && this.subject?.seat === seat;
  }

  /** A person who may still claim. Resolves if the hand gets home first. */
  wait(seat: SeatIndex): Promise<void> {
    if (!this.subject || this.expired) return Promise.resolve();
    return new Promise(resolve => this.waiting.set(seat, resolve));
  }

  /** `seat` pressed Claim: stop the hand. False if it was already too late. */
  freeze(seat: SeatIndex): boolean {
    if (!this.subject || this.expired || !this.waiting.has(seat)) return false;
    if (this.choosing.size === 0) this.used = this.elapsed();
    this.choosing.add(seat);
    this.arm();
    this.onChange();
    return true;
  }

  /** `seat` backed out without answering. */
  thaw(seat: SeatIndex): void {
    if (!this.choosing.delete(seat)) return;
    this.resume();
    this.onChange();
  }

  /** `seat` has given its final answer. */
  answer(seat: SeatIndex, claimed: boolean): void {
    this.waiting.delete(seat);
    // Noted first, while the clock still reads as stopped.
    if (claimed) this.noteClaim();
    const wasChoosing = this.choosing.delete(seat);
    // Their answer is what sends the hand out.
    const released = this.holds(seat);
    if (released) this.held = false;
    if (wasChoosing || released) this.resume();
    this.arm();
    this.onChange();
  }

  /** A claim is in (computer players report theirs here). */
  claimed(): void {
    if (!this.subject || this.claimIn) return;
    this.noteClaim();
    this.arm();
    this.onChange();
  }

  /** Resolves when the window may be resolved. */
  settle(): Promise<void> {
    if (!this.subject || this.expired) return Promise.resolve();
    return new Promise(resolve => {
      this.settlers.push(resolve);
      this.arm();
    });
  }

  close(): void {
    this.disarm();
    this.subject = null;
    this.choosing.clear();
    this.waiting.clear();
    this.settlers = [];
  }

  view(): ReachStage | undefined {
    if (!this.subject || this.expired) return undefined;
    const frozen = this.choosing.size > 0;
    const used = frozen ? this.used : this.elapsed();
    const progress = Math.min(1, used / this.total);
    const stage = frozen ? 'frozen' : this.claimIn ? 'withdrawing'
      : this.held ? 'ready' : 'reaching';
    const remainingMs = stage === 'withdrawing'
      ? Math.max(0, this.withdrawUntil - Date.now())
      : Math.max(0, this.total - used);
    const { seat, source, byHand } = this.subject;
    return {
      seat,
      source,
      ...(byHand ? { deal: this.held ? 'wait' as const : 'gone' as const } : {}),
      id: this.id,
      stage,
      // A withdrawing hand starts back from where it was when the claim came.
      progress: stage === 'withdrawing' ? this.claimProgress : progress,
      remainingMs,
      choosing: [...this.choosing],
    };
  }

  private claimProgress = 0;

  private noteClaim(): void {
    if (this.claimIn) return;
    this.claimIn = true;
    const used = this.choosing.size > 0 ? this.used : this.elapsed();
    this.claimProgress = Math.min(1, used / this.total);
    this.withdrawUntil = Date.now() + Math.max(REACH_MS.withdraw, this.total - used);
  }

  private elapsed(): number {
    return this.choosing.size > 0 || this.held ? this.used : this.used + Date.now() - this.since;
  }

  private resume(): void {
    if (this.choosing.size > 0) return;
    this.since = Date.now();
    if (this.claimIn) {
      this.withdrawUntil = Date.now() + Math.max(REACH_MS.withdraw, this.total - this.used);
    }
    this.arm();
  }

  private disarm(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Sets the one timer for whatever ends the window next. */
  private arm(): void {
    this.disarm();
    if (!this.subject || this.expired || this.choosing.size > 0) return;
    let ms: number;
    if (this.claimIn) {
      // With nobody left who could better the claim, only the return is shown.
      if (this.waiting.size === 0) {
        this.withdrawUntil = Math.min(this.withdrawUntil, Date.now() + REACH_MS.withdraw);
      }
      ms = this.withdrawUntil - Date.now() + (this.waiting.size === 0 ? 0 : REACH_MS.grace);
    } else if (this.held) {
      return;
    } else {
      ms = this.total + REACH_MS.grace - this.elapsed();
    }
    this.timer = setTimeout(() => this.expire(), Math.max(0, ms));
  }

  private expire(): void {
    this.timer = null;
    this.expired = true;
    const done = [...this.waiting.values(), ...this.settlers];
    this.waiting.clear();
    this.settlers = [];
    done.forEach(resolve => resolve());
  }
}
