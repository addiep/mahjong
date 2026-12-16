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

/** Cube rotation that brings each face to the front. */
const SHOW: Record<number, readonly [number, number]> = {
  1: [0, 0], 2: [-90, 0], 3: [0, -90], 4: [0, 90], 5: [90, 0], 6: [0, 180],
};

function Die({ value, index }: { value: number; index: number }) {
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
    const move = moverRef.current?.animate([
      { transform: `translate(${side * 140}px, 220px) scale(1.5)`, offset: 0 },
      { transform: `translate(${side * 30}px, -34px) scale(1.25)`, offset: 0.45 },
      { transform: 'translate(0, 0) scale(1)', offset: 0.65 },
      { transform: `translate(${side * -10}px, -12px) scale(1.04)`, offset: 0.82 },
      { transform: 'translate(0, 0) scale(1)', offset: 1 },
    ], { duration, easing: 'ease-out' });
    const spin = cubeRef.current?.animate([
      { transform: `rotateZ(${lie + side * 400}deg) rotateX(${x + 900}deg) rotateY(${y + side * 720}deg)` },
      { transform: rest },
    ], { duration, easing: 'cubic-bezier(0.15, 0.7, 0.35, 1)' });
    return () => { move?.cancel(); spin?.cancel(); };
  }, [value, index, lie, rest, x, y]);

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

export function Dice({ roll }: { roll: DiceRoll }) {
  return (
    <div className={styles.dice} role="img" aria-label={`Dice: ${roll[0]} and ${roll[1]}`}>
      <Die value={roll[0]} index={0} />
      <Die value={roll[1]} index={1} />
    </div>
  );
}
