/**
 * When a player claims a discard, shows their hand going out to the table,
 * taking the tile from where it lay and carrying it to their exposed tiles.
 * The game has already moved on by then; this only dresses it. The discard is
 * remembered from the last screen it was on, since by now it has left the pool.
 */

import { useLayoutEffect, useRef } from 'react';
import type { GameState } from '@mahjong/engine';
import { centreOf, type Side } from '../components/HandReach';
import { playTrip } from '../lib/handTrip';

interface Seen {
  readonly melds: readonly number[];
  readonly last: { id: string; rect: DOMRect; html: string } | null;
}

export function useClaimHand(state: GameState, positionOf: (seat: number) => Side): void {
  const seen = useRef<Seen | null>(null);

  useLayoutEffect(() => {
    const before = seen.current;
    const melds = state.players.map(p => p.melds.length);

    if (before?.last) {
      const { id, rect, html } = before.last;
      const claimer = state.players.find(
        p => p.melds.length > (before.melds[p.seat] ?? 0) && p.melds[p.melds.length - 1]!.tiles.some(t => t.id === id),
      );
      const meld = claimer
        ? document.querySelector(`[data-seat="${claimer.seat}"] [data-meld-tile="${id}"]`)?.closest<HTMLElement>('[data-meld]')
        : null;
      if (claimer && meld) {
        // The tile arrives with the hand: the group stays hidden until it does.
        meld.style.visibility = 'hidden';
        const target = () => centreOf(
          document.querySelector(`[data-seat="${claimer.seat}"] [data-meld-tile="${id}"]`));
        playTrip({
          seat: claimer.seat,
          side: positionOf(claimer.seat),
          pickup: () => ({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }),
          drop: target,
          carry: { html, width: rect.width, height: rect.height },
          endScale: () => {
            const r = document.querySelector(`[data-seat="${claimer.seat}"] [data-meld-tile="${id}"]`)
              ?.getBoundingClientRect();
            return r ? r.width / Math.max(1, rect.width) : 1;
          },
          onDrop: () => { meld.style.visibility = ''; },
          onEnd: () => { meld.style.visibility = ''; },
        });
      }
    }

    const lastTile = state.discardPool[state.discardPool.length - 1];
    const el = lastTile ? document.querySelector<HTMLElement>(`[data-discard="${lastTile.id}"]`) : null;
    seen.current = {
      melds,
      last: lastTile && el
        // The copy carried by the hand is not marked as the last discard.
        ? { id: lastTile.id, rect: el.getBoundingClientRect(), html: el.innerHTML.replace(/<rect[^>]*stroke-width="(?:3\.5|1\.2)"[^>]*>/g, '') }
        : null,
    };
  });
}
