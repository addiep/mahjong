/**
 * The next player's hand reaching in for their tile: from their side of the
 * table to the wall, and back to their rack. Draws what `state.reach` says; the
 * server keeps the time. Purely cosmetic, and never takes a click.
 */

import { useEffect, useRef } from 'react';
import { wallView, type GameState, type ReachStage, type SeatIndex } from '@mahjong/engine';
import styles from './HandReach.module.css';

export type Side = 'bottom' | 'right' | 'top' | 'left';
export type Point = { readonly x: number; readonly y: number };

/** How long the hand takes to leave once the tile is in the rack. */
const LEAVE_MS = 350;
/** How far off the screen it starts. */
const OFF = 90;

/** The four fingers, then the thumb, as thick rounded strokes. */
const DIGITS = [
  { d: 'M-50 -13 L-8 -17', w: 10 },
  { d: 'M-48 -1 L-2 -3', w: 10 },
  { d: 'M-50 11 L-8 12', w: 10 },
  { d: 'M-52 22 L-21 27', w: 8.5 },
  { d: 'M-68 -13 Q-58 -30 -41 -31', w: 11.5 },
] as const;
const PALM = 'M-98 -17 C-82 -18 -70 -22 -52 -20 C-44 -18 -43 22 -52 27 C-68 29 -80 19 -98 17 Z';

export const centreOf = (el: Element | null): Point | null => {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

export const mix = (a: Point, b: Point, f: number): Point =>
  ({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });

export const ease = (f: number) => (f < 0.5 ? 2 * f * f : 1 - (-2 * f + 2) ** 2 / 2);

/** The wall stack the next tile comes off. */
function sourceStack(state: GameState, source: ReachStage['source']): number | null {
  const cut = state.wallCut;
  if (!cut || source === 'none') return null;
  const remaining = state.wall.live.length + state.wall.dead.length;
  const replacements = state.wall.replacementsDrawn ?? 0;
  const loose = source === 'loose';
  const before = wallView({ cut, remaining, replacements });
  const after = wallView({
    cut, remaining: remaining - 1, replacements: replacements + (loose ? 1 : 0),
  });
  const changed = before.findIndex((s, i) => (loose && s.loose && !after[i]!.loose)
    || (!loose && (s.top !== after[i]!.top || s.bottom !== after[i]!.bottom)));
  return changed < 0 ? null : changed;
}


/** The sleeve and hand, fingertips at the origin pointing along +x. */
export function HandShape() {
  return (
    <>
        <div className={styles.sleeve} />
        {/* Fingertips at the origin, pointing along +x. */}
        <svg className={styles.hand} width="112" height="76" viewBox="-104 -38 112 76">
          {/* Outlines first, then skin over them, so the hand reads as one
              shape with four separate fingers and a thumb. */}
          <g fill="none" strokeLinecap="round">
            {DIGITS.map(d => <path key={d.d} d={d.d} stroke="#9c6b4a" strokeWidth={d.w + 3} />)}
          </g>
          <path d={PALM} fill="#e6b48c" stroke="#9c6b4a" strokeWidth="1.5" strokeLinejoin="round" />
          <g fill="none" stroke="#e6b48c" strokeLinecap="round">
            {DIGITS.map(d => <path key={d.d} d={d.d} strokeWidth={d.w} />)}
          </g>
        </svg>
    </>
  );
}

export function HandReach({ state, positionOf }: {
  state: GameState;
  /** Which side of the screen a seat is drawn on. */
  positionOf: (seat: SeatIndex) => Side;
}) {
  // Nothing moves while the next player has yet to press Deal.
  const reach = state.phase === 'HAND_OVER' || state.reach?.stage === 'ready'
    ? undefined : state.reach;
  const armRef = useRef<HTMLDivElement>(null);
  const tileRef = useRef<HTMLDivElement>(null);
  // What was last drawn, so the hand can leave from there.
  const last = useRef<{ at: Point; home: Point } | null>(null);
  const side = reach ? positionOf(reach.seat) : 'bottom';
  const ring = reach ? sourceStack(state, reach.source) : null;

  const draw = (at: Point, home: Point, carrying: boolean) => {
    last.current = { at, home };
    const arm = armRef.current;
    const tile = tileRef.current;
    if (!arm || !tile) return;
    const angle = Math.atan2(at.y - home.y, at.x - home.x);
    arm.style.display = 'block';
    arm.style.transform = `translate(${at.x}px, ${at.y}px) rotate(${angle}rad)`;
    tile.style.display = carrying ? 'block' : 'none';
    tile.style.transform = `translate(${at.x}px, ${at.y}px) translate(-50%, -50%)`;
  };

  useEffect(() => {
    let frame = 0;
    const started = performance.now();

    if (!reach) {
      // The tile is home: the empty hand slips away.
      const from = last.current;
      const leave = () => {
        const f = from ? (performance.now() - started) / LEAVE_MS : 1;
        if (from && f < 1) {
          draw(mix(from.at, from.home, ease(f)), from.home, false);
          frame = requestAnimationFrame(leave);
        } else {
          last.current = null;
          if (armRef.current) armRef.current.style.display = 'none';
          if (tileRef.current) tileRef.current.style.display = 'none';
        }
      };
      leave();
      return () => cancelAnimationFrame(frame);
    }

    // The tile being fetched is hidden in the wall while the hand has it.
    let lifted: HTMLElement | null = null;
    const putBack = () => { if (lifted) lifted.style.visibility = ''; lifted = null; };
    const lift = () => {
      const stack = ring === null ? null : document.querySelector(`[data-ring="${ring}"]`);
      const tile = stack?.lastElementChild as HTMLElement | null | undefined;
      if (tile && tile !== lifted) { putBack(); lifted = tile; tile.style.visibility = 'hidden'; }
    };

    const step = () => {
      const rack = centreOf(document.querySelector(`[data-seat="${reach.seat}"]`));
      if (!rack) return;
      const home: Point =
        side === 'bottom' ? { x: rack.x, y: window.innerHeight + OFF }
        : side === 'top' ? { x: rack.x, y: -OFF }
        : side === 'left' ? { x: -OFF, y: rack.y }
        : { x: window.innerWidth + OFF, y: rack.y };
      const middle = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
      // With no tile left, it hovers part of the way to the middle.
      const stack = ring === null ? null
        : centreOf(document.querySelector(`[data-ring="${ring}"]`));
      const target = stack ?? mix(rack, middle, 0.5);
      const along = (p: number) => p < 0.5
        ? mix(home, target, ease(p * 2))
        : mix(target, stack ? rack : home, ease(p * 2 - 1));

      const t = reach.remainingMs > 0
        ? Math.min(1, (performance.now() - started) / reach.remainingMs) : 1;
      if (reach.stage === 'withdrawing') {
        putBack();
        draw(mix(along(reach.progress), home, ease(t)), home, false);
      } else {
        const p = reach.stage === 'frozen'
          ? reach.progress : reach.progress + (1 - reach.progress) * t;
        const carrying = stack !== null && p >= 0.5;
        if (carrying) lift(); else putBack();
        draw(along(p), home, carrying);
      }
      frame = requestAnimationFrame(step);
    };
    step();
    return () => { cancelAnimationFrame(frame); putBack(); };
    // Restarted by each message from the server about the hand.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reach?.id, reach?.stage, reach?.progress, reach?.remainingMs, side, ring]);

  const claimers = reach?.choosing.map(seat => state.players[seat]?.name) ?? [];

  return (
    <>
      <div ref={tileRef} className={styles.tile} aria-hidden="true" />
      <div ref={armRef} className={styles.arm} aria-hidden="true">
        <HandShape />
      </div>
      {claimers.length > 0 && (
        <p className={styles.note} role="status">{claimers.join(' and ')}: claim!</p>
      )}
    </>
  );
}
