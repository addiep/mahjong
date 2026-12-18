/**
 * Module 2.3 (part) — UI: the Wall
 *
 * Renders the undrawn tiles as a square ring of face-down stacks around the
 * central table, two tiles high, exactly as the wall sits between the players
 * and the discards in a real game.
 *
 * It is one continuous wall drawn from both ends. Normal draws come off the
 * "live" end and the wall recedes from there, one tile at a time, in a
 * clockwise direction around the ring — every remaining tile stays exactly
 * where it is (nothing shifts). Loose tiles (kong / flower replacements)
 * simply come off the *other* end of the same wall; there is nothing special
 * about them beyond that, so they recede from the far end, anticlockwise
 * (the two ends of one linear strip, wrapped into a ring, necessarily recede
 * in opposite rotational senses).
 *
 * Each stack is two tiles. Every tile shows the same light top face, raised a layer
 * above the one beneath it, with its thickness showing below (2026-12-18). An odd
 * remaining count renders the front stack as one such tile, so every individual
 * draw is visible and a lone tile looks as solid as a full stack.
 *
 * Presentational only: it reads counts from the GameState wall; the discards are
 * passed as children and sit inset within the ring.
 *
 * Playtesting round 2 changes:
 * - Tile stacks enlarged to match face-up tile size (34x52 px, PITCH 36).
 * - Yellow next-tile border and arrow removed.
 *
 * Playtesting round 4 changes (2026-06-18):
 * - Wall capped at MAX_PER_SIDE (18) stacks per side — two layers of 18 = 36
 *   tiles per side maximum, matching a real game's wall layout on any screen.
 * - Single remaining tile (upper drawn) now shown with backHalfTop (−6 px)
 *   rather than a flat rectangle, so it reads as 3D. Full-stack depth increased
 *   from −8 px to −12 px for a clearer two-tile visual.
 *
 * Direction fix (2026-07-02): the live wall was receding anticlockwise, which
 * matched a mistaken 2026-06-18 decisions-log correction ("both directions are
 * the same"). Standard HK/Cantonese play has turn order anticlockwise but the
 * wall itself taken clockwise -- confirmed against MJrules.md's original intent
 * and external references (e.g. the classic "wall pushed out clockwise
 * beginning with East" rule). Fixed by swapping which end of `slots` the live
 * vs. dead segment is sliced from; see MJrules.md / DECISIONS.md for the
 * corrected entry.
 *
 * The ring is always four walls of 18 stacks, shrunk if the window is small, so
 * that counting along a wall with the dice means what it says. Which stacks are
 * left comes from the engine's `wallView`; this only places them on screen.
 */

import { type CSSProperties, type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from 'react';
import { RING_STACKS, STACKS_PER_WALL, type WallStack } from '@mahjong/engine';
import styles from './Wall.module.css';

const PITCH  = 36;  // spacing between stack centres along an edge
const DEPTH  = 46;  // how far a stack reaches in from its edge
const MARGIN = 22;  // distance from the frame edge to a stack's centre line
const SIDE   = STACKS_PER_WALL * PITCH;

interface Slot { readonly x: number; readonly y: number; readonly vertical: boolean; }

/**
 * The 72 stack positions, clockwise: top wall, right, bottom, left, each
 * starting at the right-hand end as its owner sees it.
 */
function perimeterSlots(w: number, h: number, scale: number): Slot[] {
  const p = PITCH * scale;
  const m = MARGIN * scale;
  const along = (centre: number, i: number) => centre + (i - (STACKS_PER_WALL - 1) / 2) * p;
  const side = (fn: (i: number) => Slot) => Array.from({ length: STACKS_PER_WALL }, (_, i) => fn(i));
  return [
    ...side(i => ({ x: along(w / 2, i), y: m, vertical: false })),
    ...side(i => ({ x: w - m, y: along(h / 2, i), vertical: true })),
    ...side(i => ({ x: along(w / 2, STACKS_PER_WALL - 1 - i), y: h - m, vertical: false })),
    ...side(i => ({ x: m, y: along(h / 2, STACKS_PER_WALL - 1 - i), vertical: true })),
  ];
}

function useElementSize<T extends HTMLElement>(ref: RefObject<T>): { w: number; h: number } {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/**
 * One stack at a slot: darker bottom tile, lighter top tile raised onto it, and
 * on two stacks near the break a loose tile on top of both. A lone tile is drawn
 * half raised so it still reads as solid.
 */
function Stack({ stack, ring, slot, scale, counted }: {
  stack: WallStack; ring: number; slot: Slot; scale: number; counted: boolean;
}) {
  return (
    <div
      className={`${styles.stack} ${counted ? styles.counted : ''}`}
      data-ring={ring}
      style={{
        left: `${slot.x}px`,
        top: `${slot.y}px`,
        transform: `translate(-50%, -50%) rotate(${slot.vertical ? 90 : 0}deg) scale(${scale})`,
        zIndex: stack.loose ? 1 : undefined,
      } as CSSProperties}
    >
      {/* Every tile has the same light top face, raised one layer higher than the one below,
          with its own thickness showing beneath. Removing one leaves the next looking solid. */}
      {stack.bottom && <span className={styles.backTile} style={{ '--h': 1 } as CSSProperties} />}
      {stack.top && <span className={styles.backTile} style={{ '--h': stack.bottom ? 2 : 1 } as CSSProperties} />}
      {stack.loose && (
        <span className={styles.backTile} style={{ '--h': +stack.bottom + +stack.top + 1 } as CSSProperties} />
      )}
    </div>
  );
}

export interface WallFrameProps {
  /** The 72 stacks in ring order, from the right-hand end of East's wall. */
  readonly stacks: readonly WallStack[];
  /** Which side of the screen East sits on: 0 top, 1 right, 2 bottom, 3 left. */
  readonly eastSide: number;
  /** Ring indices to pick out, while the dice are being counted. */
  readonly counted?: ReadonlySet<number> | undefined;
  /** The discard pool, rendered inset within the ring. */
  readonly children: ReactNode;
}

export function WallFrame({ stacks, eastSide, counted, children }: WallFrameProps) {
  const ref = useRef<HTMLDivElement>(null);
  const { w, h } = useElementSize(ref);
  // The side walls must clear the top and bottom ones, and vice versa.
  const scale = Math.min(1, h / (SIDE + 24), (w - 2 * DEPTH - 20) / SIDE);
  const slots = w > 0 && h > 0 && scale > 0 ? perimeterSlots(w, h, scale) : [];
  const inset = `${Math.round(48 * Math.max(0, scale))}px`;

  return (
    <div
      ref={ref}
      className={styles.frame}
      aria-label={`Wall: ${stacks.reduce((n, s) => n + +s.top + +s.bottom + +s.loose, 0)} tiles remaining`}
    >
      {slots.length > 0 && stacks.map((stack, ring) => {
        const slot = slots[(ring + eastSide * STACKS_PER_WALL) % RING_STACKS]!;
        // Gaps are still rendered, so tiles can fly from where they were.
        return (
          <Stack key={ring} stack={stack} ring={ring} slot={slot} scale={scale}
            counted={counted?.has(ring) ?? false} />
        );
      })}

      <div className={styles.inner} style={{ left: inset, top: inset, right: inset, bottom: inset } as CSSProperties}>
        {children}
      </div>
    </div>
  );
}

export default WallFrame;
