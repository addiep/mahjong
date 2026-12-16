/** Throws a face-down tile from one element on the table to another. */

import { OPENING_MS } from '@mahjong/engine';
import styles from '../components/Opening.module.css';

export function flyTile(from: Element | null, to: Element | null, delay = 0): void {
  if (!from || !to || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  const tile = document.createElement('div');
  tile.className = styles.flyer ?? '';
  tile.style.width = `${b.width}px`;
  tile.style.height = `${b.height}px`;
  document.body.appendChild(tile);
  const at = (r: DOMRect, scale: number) =>
    `translate(${r.left + r.width / 2 - b.width / 2}px, ${r.top + r.height / 2 - b.height / 2}px) scale(${scale})`;
  const flight = tile.animate(
    [{ transform: at(a, a.width / Math.max(1, b.width)) }, { transform: at(b, 1) }],
    { duration: OPENING_MS.flight, delay, easing: 'ease-in-out', fill: 'both' },
  );
  const remove = () => tile.remove();
  flight.onfinish = remove;
  flight.oncancel = remove;
}
