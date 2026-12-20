/**
 * The opening of a hand: the two dice throws, where they break the wall, the
 * order the tiles are dealt in, and what the wall looks like at any point.
 *
 * East throws to choose a wall (counting anticlockwise, East as 1). The owner of
 * that wall throws again and counts that many stacks from the right-hand end of
 * it. The two tiles of the last stack counted are lifted out and set on top of
 * the wall as the loose tiles; dealing starts just past the gap.
 *
 * The wall is a ring of 72 stacks numbered clockwise, starting at the right-hand
 * end of East's wall. Pure and cosmetic: the tiles themselves are shuffled by
 * `buildWall`, so none of this changes what anyone is dealt.
 */

import type { SeatIndex } from './game-state.js';

export const STACKS_PER_WALL = 18;
export const RING_STACKS = STACKS_PER_WALL * 4;
/** Tiles in the ring once the two loose tiles have been lifted out of it. */
const RING_TILES = 142;
const TOTAL_TILES = 144;

export type Dice = readonly [number, number];

/** Where the wall is broken: whose wall, and how many stacks from its right end. */
export interface WallCut {
  readonly wallSeat: SeatIndex;
  readonly count:    number;
}

/** The part of the opening in progress; absent once play has begun. */
export interface OpeningStage {
  /** 'throw': waiting for the dice. 'rolled': showing them. 'deal': dealing. */
  readonly stage:   'throw' | 'rolled' | 'deal';
  readonly round:   1 | 2;
  /** The seat throwing the dice. */
  readonly thrower: SeatIndex;
  /** True when the thrower is a connected human, who gets the button. */
  readonly human:   boolean;
  readonly dice?:   Dice | undefined;
}

// --- Timings (ms), shared so the server waits exactly as long as the screen -----

export const OPENING_MS = {
  /** A computer player's pause before it throws. */
  aiThrow:  1200,
  /** The dice tumbling and then being read. */
  rolled:   2800,
  /** Breaking the wall and setting out the loose tiles. */
  wallBreak: 2000,
  dealStep:  300,
  /** One tile in the air. */
  flight:    280,
  flower:    1200,
  /** Everyone's flowers and seasons lie exposed before the hands go out for replacements. */
  flowersOut: 900,
  /** After a pair of loose tiles is used, a hand goes out and sets up two new ones. */
  restock:   3000,
  settle:    600,
} as const;

export function dealDurationMs(replacements: number): number {
  return OPENING_MS.wallBreak + DEAL_STEPS.length * OPENING_MS.dealStep
    + (replacements > 0 ? OPENING_MS.flowersOut : 0)
    + replacements * OPENING_MS.flower
    + Math.floor(replacements / 2) * OPENING_MS.restock
    + OPENING_MS.settle;
}

// --- Dice -----

export function throwDice(random: () => number = Math.random): Dice {
  const die = () => 1 + Math.floor(random() * 6);
  return [die(), die()];
}

export function diceTotal(d: Dice): number {
  return d[0] + d[1];
}

/** East counts round the players anticlockwise (seat order), themselves as 1. */
export function wallSeatFor(total: number): SeatIndex {
  return ((total - 1) % 4) as SeatIndex;
}

/** Ring index of the right-hand end of a seat's wall. */
export function wallStart(seat: SeatIndex): number {
  return ((4 - seat) % 4) * STACKS_PER_WALL;
}

/** Ring index of the stack that is lifted out to make the break. */
export function breakStack(cut: WallCut): number {
  return (wallStart(cut.wallSeat) + cut.count - 1) % RING_STACKS;
}

/** Ring indices of the stacks the loose tiles sit on, in the order they are used. */
export function looseStacks(cut: WallCut): readonly [number, number] {
  const b = breakStack(cut);
  return [(b - 3 + RING_STACKS) % RING_STACKS, (b - 1 + RING_STACKS) % RING_STACKS];
}

/**
 * The stack the j-th loose tile (0 is the next one used) sits on. They go in
 * pairs: the first pair are the two lifted break tiles, on the end stack of the
 * wall and the one two along from it (one stack between them). When both are
 * used, the end stack is taken whole and its two tiles are set on top of the
 * new end stack and the one two along from it, and so on.
 */
export function looseTileStack(cut: WallCut, j: number): number {
  const end = breakStack(cut) - 1 - Math.floor(j / 2);
  return (((j % 2 === 0 ? end - 2 : end) % RING_STACKS) + RING_STACKS) % RING_STACKS;
}

// --- The deal -----

/** A tile's place counting from the break: 0 is the top of the first stack. */
export type Ordinal = number;

export interface DealStep {
  readonly seat:  SeatIndex;
  readonly tiles: readonly Ordinal[];
}

const top = (stack: number): Ordinal => stack * 2;
const bottom = (stack: number): Ordinal => stack * 2 + 1;

/**
 * Four at a time to each player, three times round; then East takes the top
 * tiles of the first and third stacks and the others one each.
 */
export const DEAL_STEPS: readonly DealStep[] = [
  ...Array.from({ length: 12 }, (_, i): DealStep => ({
    seat: (i % 4) as SeatIndex,
    tiles: [top(i * 2), bottom(i * 2), top(i * 2 + 1), bottom(i * 2 + 1)],
  })),
  { seat: 0, tiles: [top(24), top(26)] },
  { seat: 1, tiles: [bottom(24)] },
  { seat: 2, tiles: [top(25)] },
  { seat: 3, tiles: [bottom(25)] },
];

/** How many tiles a seat holds after the first `steps` steps of the deal. */
export function dealtTo(seat: number, steps: number): number {
  return DEAL_STEPS.slice(0, steps)
    .reduce((n, s) => n + (s.seat === seat ? s.tiles.length : 0), 0);
}

/** Ring index of the stack holding this ordinal. */
export function ordinalStack(cut: WallCut, ordinal: Ordinal): number {
  return (breakStack(cut) + 1 + Math.floor(ordinal / 2)) % RING_STACKS;
}

/** The ordinal of the i-th replacement drawn from the far end, after the loose tiles. */
export function farEndOrdinal(i: number): Ordinal {
  return (RING_TILES / 2 - 1 - Math.floor(i / 2)) * 2 + (i % 2);
}

// --- What the wall looks like -----

export interface WallStack {
  readonly top:    boolean;
  readonly bottom: boolean;
  /** A loose tile sits on top of this stack. */
  readonly loose:  boolean;
}

export interface WallViewInput {
  /** Undefined, or `broken: false`, gives the whole unbroken wall. */
  readonly cut?:    WallCut | undefined;
  readonly broken?: boolean;
  /** During the deal: how many steps have been taken. */
  readonly dealSteps?: number | undefined;
  /** After the deal: tiles remaining in the wall (live plus dead). */
  readonly remaining?: number;
  /** Tiles taken as replacements (loose tiles first, then the far end). */
  readonly replacements?: number;
}

export function wallView({
  cut, broken = true, dealSteps, remaining, replacements = 0,
}: WallViewInput): WallStack[] {
  const stacks = Array.from({ length: RING_STACKS }, () => ({ top: true, bottom: true, loose: false }));
  if (!cut || !broken) return stacks;

  const take = (ordinal: Ordinal) => {
    const s = stacks[ordinalStack(cut, ordinal)]!;
    if (ordinal % 2 === 0) s.top = false; else s.bottom = false;
  };
  const gap = stacks[breakStack(cut)]!;
  gap.top = false;
  gap.bottom = false;

  let front: number;
  if (dealSteps !== undefined) {
    DEAL_STEPS.slice(0, dealSteps).forEach(s => s.tiles.forEach(take));
    front = 0;
  } else {
    front = TOTAL_TILES - (remaining ?? TOTAL_TILES) - replacements;
  }

  // Tiles still in the wall, loose ones included.
  const dealt = dealSteps !== undefined
    ? DEAL_STEPS.slice(0, dealSteps).reduce((n, s) => n + s.tiles.length, 0) : 0;
  const left = Math.max(0, remaining ?? TOTAL_TILES - dealt - replacements);
  // The loose tiles go in pairs, and a pair is replaced only when both are used.
  const pair = Math.floor(replacements / 2);
  const looseNow = [replacements, replacements + 1]
    .filter(j => j <= pair * 2 + 1 && j - replacements < left);

  // Far end first: where the two ends meet, the front takes what is left. From
  // the second pair on, the loose tiles have come off the far end a stack at a
  // time; the ones not yet used are up on the wall.
  const farEnd = new Set<Ordinal>();
  for (let k = 0; k < pair * 2; k++) {
    if (k + 2 < replacements || looseNow.includes(k + 2)) farEnd.add(farEndOrdinal(k));
  }
  farEnd.forEach(take);
  for (let i = 0, n = front; n > 0 && i < RING_TILES; i++) {
    if (!farEnd.has(i)) { take(i); n--; }
  }

  looseNow.forEach(j => { stacks[looseTileStack(cut, j)]!.loose = true; });
  return stacks;
}
