/**
 * Draws the hands sent out by `playTrip`: out from the player's side of the
 * table to a tile, carrying it across and home again. One arm per trip, so
 * several can be on the way at once.
 */

import { useEffect, useRef, useState } from 'react';
import { HandShape, centreOf, ease, mix, type Point } from './HandReach';
import { onTrip, playTrip, TRIP_MS, type TripSpec } from '../lib/handTrip';
import styles from './HandReach.module.css';

/** Off the edge of the screen, on a seat's side, level with its rack. */
function homeOf(spec: TripSpec): Point | null {
  const rack = centreOf(document.querySelector(`[data-seat="${spec.seat}"]`));
  if (!rack) return null;
  const OFF = 90;
  return spec.side === 'bottom' ? { x: rack.x, y: window.innerHeight + OFF }
    : spec.side === 'top' ? { x: rack.x, y: -OFF }
    : spec.side === 'left' ? { x: -OFF, y: rack.y }
    : { x: window.innerWidth + OFF, y: rack.y };
}

function Trip({ spec, onDone }: { spec: TripSpec; onDone: () => void }) {
  const armRef = useRef<HTMLDivElement>(null);
  const tileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const { reach, grab, carry, drop, leave } = TRIP_MS;
    const marks = [reach, reach + grab, reach + grab + carry, reach + grab + carry + drop,
      reach + grab + carry + drop + leave];
    let start = 0;
    let frame = 0;
    let begun = false;
    let grabbed = false;
    let dropped = false;
    let ended = false;
    const last: { home: Point | null; a: Point | null; b: Point | null } =
      { home: null, a: null, b: null };

    const end = () => {
      if (ended) return;
      ended = true;
      cancelAnimationFrame(frame);
      // A trip cut short still leaves the screen as the game has it.
      if (!grabbed) spec.onGrab?.();
      if (!dropped) spec.onDrop?.();
      spec.onEnd?.();
      onDone();
    };

    const step = (now: number) => {
      if (!begun) { begun = true; start = now + (spec.delay ?? 0); }
      const t = now - start;
      const arm = armRef.current;
      const tile = tileRef.current;
      if (!arm || !tile) return end();
      if (t < 0) { frame = requestAnimationFrame(step); return; }
      last.home = homeOf(spec) ?? last.home;
      last.a = spec.pickup() ?? last.a;
      last.b = spec.drop() ?? last.b;
      const { home, a, b } = last;
      if (!home || !a || !b) return end();

      let at: Point;
      let carrying = false;
      let k = 1;
      if (t < marks[0]!) at = mix(home, a, ease(t / reach));
      else if (t < marks[1]!) at = a;
      else if (t < marks[2]!) {
        if (!grabbed) { grabbed = true; spec.onGrab?.(); }
        const f = (t - marks[1]!) / carry;
        at = mix(a, b, ease(f));
        carrying = true;
        k = 1 + ((spec.endScale?.() ?? 1) - 1) * ease(f);
      } else if (t < marks[3]!) {
        if (!grabbed) { grabbed = true; spec.onGrab?.(); }
        at = b;
        carrying = true;
        k = spec.endScale?.() ?? 1;
      } else if (t < marks[4]!) {
        if (!dropped) { dropped = true; spec.onDrop?.(); }
        at = mix(b, home, ease((t - marks[3]!) / leave));
      } else return end();
      // Once it is down, the real tile takes over from the carried one.
      if (t >= marks[3]!) carrying = false;
      if (t >= marks[1]! && !grabbed) { grabbed = true; spec.onGrab?.(); }

      const angle = Math.atan2(at.y - home.y, at.x - home.x);
      arm.style.display = 'block';
      arm.style.transform = `translate(${at.x}px, ${at.y}px) rotate(${angle}rad)`;
      tile.style.display = carrying ? 'block' : 'none';
      tile.style.transform =
        `translate(${at.x}px, ${at.y}px) translate(-50%, -50%) scale(${k})`;
      frame = requestAnimationFrame(step);
    };

    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
    // One trip, started once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const c = spec.carry;
  return (
    <>
      <div
        ref={tileRef}
        className={c === 'back' ? styles.tile : styles.tripTile}
        style={c === 'back' ? undefined : { width: c.width, height: c.height }}
        aria-hidden="true"
        {...(c === 'back' ? {} : { dangerouslySetInnerHTML: { __html: c.html } })}
      />
      <div ref={armRef} className={styles.arm} aria-hidden="true"><HandShape /></div>
    </>
  );
}

export function TripHands() {
  const [trips, setTrips] = useState<{ id: number; spec: TripSpec }[]>([]);
  const next = useRef(0);
  useEffect(() => onTrip(spec => {
    const id = next.current++;
    setTrips(t => [...t, { id, spec }]);
  }), []);
  return (
    <>
      {trips.map(({ id, spec }) => (
        <Trip key={id} spec={spec} onDone={() => setTrips(t => t.filter(x => x.id !== id))} />
      ))}
    </>
  );
}

export { playTrip };
