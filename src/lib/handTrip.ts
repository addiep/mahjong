/**
 * A hand that goes out from a player's side of the table, picks something up,
 * carries it to a place on the table and goes home. Purely for show: the game
 * has already moved on, and `onGrab` / `onDrop` are where the screen catches up
 * (the tile leaves where it was; the tile arrives where it is going).
 */

import type { Point, Side } from '../components/HandReach';

export interface TripSpec {
  /** Whose hand it is, and so where it comes from. */
  readonly seat: number;
  readonly side: Side;
  /** Where the tile is picked up and where it goes (read as the hand moves). */
  readonly pickup: () => Point | null;
  readonly drop: () => Point | null;
  /** What is carried: a copy of a face-up tile, or just a tile back. */
  readonly carry: { readonly html: string; readonly width: number; readonly height: number } | 'back';
  /** The carried tile ends at this size relative to how it started (1 = same). */
  readonly endScale?: () => number;
  readonly onGrab?: () => void;
  readonly onDrop?: () => void;
  /** Always called when the trip is over, however it ended. */
  readonly onEnd?: () => void;
  readonly delay?: number;
}

type Listener = (spec: TripSpec) => void;
const listeners = new Set<Listener>();

export function onTrip(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** When the latest hand trip will be over (ms, performance.now clock). */
let busyUntil = 0;

/** How long until every hand sent out so far has gone home; 0 when none is out. */
export function tripTimeLeft(): number {
  return Math.max(0, busyUntil - performance.now());
}

/** Sends a hand out. With reduced motion, or nobody to draw it, the tile just moves. */
export function playTrip(spec: TripSpec): void {
  const reduced = typeof window !== 'undefined'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced || listeners.size === 0) {
    spec.onGrab?.();
    spec.onDrop?.();
    spec.onEnd?.();
    return;
  }
  busyUntil = Math.max(busyUntil, performance.now() + (spec.delay ?? 0) + TRIP_TOTAL_MS);
  listeners.forEach(fn => fn(spec));
}

/** Time for each part of a trip, in ms. */
export const TRIP_MS = { reach: 450, grab: 120, carry: 450, drop: 120, leave: 300 } as const;
export const TRIP_TOTAL_MS = Object.values(TRIP_MS).reduce((a, b) => a + b, 0);
