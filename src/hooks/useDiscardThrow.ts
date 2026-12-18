/**
 * When a player discards, the tile is shown leaving their hand and landing on the table with a
 * toss: up in a short arc, turning as it goes, and settling with a small bump. Dressing only: the
 * discard is already in the pool; its real tile stays hidden until the thrown copy lands.
 *
 * Your own tile leaves from where it sat in your hand (positions are remembered from the screen
 * before); another player's leaves from their rack.
 */

import { useLayoutEffect, useRef } from 'react';
import type { GameState } from '@mahjong/engine';

interface Seen { readonly hand: number; readonly count: number; readonly lastId: string | null; }

const THROW_MS = 460;

export function useDiscardThrow(state: GameState): void {
  const seen = useRef<Seen | null>(null);
  // Where each tile of your hand was on the last screen.
  const rects = useRef(new Map<string, DOMRect>());

  useLayoutEffect(() => {
    const pool = state.discardPool;
    const last = pool[pool.length - 1];
    const before = seen.current;
    seen.current = { hand: state.handNumber, count: pool.length, lastId: last?.id ?? null };

    const rememberHand = () => {
      rects.current.clear();
      document.querySelectorAll<HTMLElement>('[data-tile-id]').forEach(el => {
        rects.current.set(el.dataset.tileId!, el.getBoundingClientRect());
      });
    };

    const thrown = before && last && before.hand === state.handNumber
      && pool.length === before.count + 1 && last.id !== before.lastId;
    if (thrown && !state.opening && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const el = document.querySelector<HTMLElement>(`[data-discard="${last.id}"]`);
      const entry = state.discardLog?.[state.discardLog.length - 1];
      const seat = entry && entry.tile.id === last.id ? entry.seat : state.currentSeat;
      const from = rects.current.get(last.id)
        ?? document.querySelector(`[data-seat="${seat}"]`)?.getBoundingClientRect();
      if (el && from) {
        const to = el.getBoundingClientRect();
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        const rot = parseFloat(getComputedStyle(el).getPropertyValue('--rot')) || 0;
        const copy = document.createElement('div');
        copy.innerHTML = el.innerHTML;
        Object.assign(copy.style, {
          position: 'fixed', left: '0', top: '0', width: `${w}px`, height: `${h}px`,
          zIndex: '45', pointerEvents: 'none', filter: 'drop-shadow(0 8px 8px rgba(0,0,0,0.4))',
        });
        (copy.firstElementChild as HTMLElement | null)?.style.setProperty('pointer-events', 'none');
        document.body.appendChild(copy);
        el.style.visibility = 'hidden';

        const at = (cx: number, cy: number, deg: number, k: number) =>
          `translate(${cx - w / 2}px, ${cy - h / 2}px) rotate(${deg}deg) scale(${k})`;
        const sx = from.left + from.width / 2;
        const sy = from.top + from.height / 2;
        const tx = to.left + to.width / 2;
        const ty = to.top + to.height / 2;
        const k0 = Math.max(0.5, Math.min(1.8, from.width / Math.max(1, w)));
        const lift = Math.min(70, Math.hypot(tx - sx, ty - sy) * 0.25);
        const finish = () => { copy.remove(); el.style.visibility = ''; };
        const flight = copy.animate([
          { transform: at(sx, sy, 0, k0), offset: 0 },
          { transform: at((sx + tx) / 2, (sy + ty) / 2 - lift, rot * 0.5 + 180, 1.15), offset: 0.5 },
          { transform: at(tx, ty, rot + 360, 1.05), offset: 0.85, easing: 'ease-in' },
          { transform: at(tx, ty, rot + 360, 1), offset: 1 },
        ], { duration: THROW_MS, easing: 'ease-out' });
        flight.onfinish = finish;
        flight.oncancel = finish;
      }
    }
    rememberHand();
  });
}
