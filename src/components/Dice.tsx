/**
 * Two dice tumbling onto the table: CSS cubes, thrown with the Web Animations
 * API. They land showing the numbers the server rolled.
 */

import { useLayoutEffect, useRef } from 'react';
import { OPENING_MS, type Dice as DiceRoll } from '@mahjong/engine';
import styles from './Opening.module.css';

const PIPS: Record<number, readonly number[]> = {
  1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8],
};

export type ThrowSide = 'bottom' | 'right' | 'top' | 'left';

/**
 * For each side of the table: the direction the thrower sits in, how far off
 * the dice start, and the axis the pair spreads along.
 */
const FROM: Record<ThrowSide, { out: readonly [number, number]; dist: number; across: readonly [number, number] }> = {
  bottom: { out: [0, 1],  dist: 220, across: [1, 0] },
  top:    { out: [0, -1], dist: 220, across: [1, 0] },
  left:   { out: [-1, 0], dist: 300, across: [0, 1] },
  right:  { out: [1, 0],  dist: 300, across: [0, 1] },
};

/** Cube rotation that brings each face to the front. */
const SHOW: Record<number, readonly [number, number]> = {
  1: [0, 0], 2: [-90, 0], 3: [0, -90], 4: [0, 90], 5: [90, 0], 6: [0, 180],
};

function Die({ value, index, from }: { value: number; index: number; from: ThrowSide }) {
  const moverRef = useRef<HTMLDivElement>(null);
  const cubeRef = useRef<HTMLDivElement>(null);
  const [x, y] = SHOW[value] ?? [0, 0];
  const lie = index === 0 ? -12 : 9;
  // A slight tip toward the viewer, so the dice still look solid at rest.
  const rest = `rotateZ(${lie}deg) rotateX(${x}deg) rotateY(${y}deg)`;

  useLayoutEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const duration = OPENING_MS.rolled / 2 + index * 120;
    const side = index === 0 ? -1 : 1;
    const { out, dist, across } = FROM[from];
    // A point `back` pixels toward the thrower and `wide` pixels sideways.
    const at = (back: number, wide: number) =>
      `translate(${out[0] * back + across[0] * side * wide}px, ${out[1] * back + across[1] * side * wide}px)`;
    const move = moverRef.current?.animate([
      { transform: `${at(dist, 140)} scale(1.5)`, offset: 0 },
      { transform: `${at(-34, 30)} scale(1.25)`, offset: 0.45 },
      { transform: 'translate(0, 0) scale(1)', offset: 0.65 },
      { transform: `${at(-12, -10)} scale(1.04)`, offset: 0.82 },
      { transform: 'translate(0, 0) scale(1)', offset: 1 },
    ], { duration, easing: 'ease-out' });
    const spin = cubeRef.current?.animate([
      { transform: `rotateZ(${lie + side * 400}deg) rotateX(${x + 900}deg) rotateY(${y + side * 720}deg)` },
      { transform: rest },
    ], { duration, easing: 'cubic-bezier(0.15, 0.7, 0.35, 1)' });
    return () => { move?.cancel(); spin?.cancel(); };
  }, [value, index, from, lie, rest, x, y]);

  return (
    <div ref={moverRef} className={styles.die}>
      <div ref={cubeRef} className={styles.cube} style={{ transform: rest }}>
        {[1, 2, 3, 4, 5, 6].map((face) => (
          <div key={face} className={`${styles.face} ${styles[`face${face}`]}`}>
            {Array.from({ length: 9 }, (_, i) => (
              <span
                key={i}
                className={PIPS[face]!.includes(i) ? (face === 1 || face === 4 ? styles.pipRed : styles.pip) : undefined}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function Dice({ roll, from = 'bottom' }: { roll: DiceRoll; from?: ThrowSide }) {
  return (
    <div className={styles.dice} role="img" aria-label={`Dice: ${roll[0]} and ${roll[1]}`}>
      <Die value={roll[0]} index={0} from={from} />
      <Die value={roll[1]} index={1} from={from} />
    </div>
  );
}
