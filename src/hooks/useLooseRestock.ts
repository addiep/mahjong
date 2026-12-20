/**
 * When the second of the two loose tiles is taken, the wall is left with none up on top. The
 * player's hand then goes out to the end of the wall and sets two new loose tiles in their
 * places. Dressing only: the wall already shows them, and they stay hidden until the hand puts
 * each one down. The same goes during the deal: when the second flower replacement of a pair is
 * done, the hand that took it sets up the next two.
 */

import { useLayoutEffect, useRef } from 'react';
import { DEAL_STEPS, RING_STACKS, wallView, type GameState, type WallStack } from '@mahjong/engine';
import { centreOf, type Side } from '../components/HandReach';
import { playTrip, TRIP_TOTAL_MS } from '../lib/handTrip';
import type { DealProgress } from './useDealProgress';

interface Seen { readonly hand: number; readonly replacements: number; readonly stacks: readonly WallStack[]; }

const stackEl = (ring: number) => document.querySelector(`[data-ring="${ring}"]`);

export function useLooseRestock(
  state: GameState,
  positionOf: (seat: number) => Side,
  deal: DealProgress | null = null,
): void {
  const seen = useRef<Seen | null>(null);

  useLayoutEffect(() => {
    const cut = state.wallCut;
    if (!cut || (state.opening && !deal)) { seen.current = null; return; }
    // During the deal the replacements are the flowers put down so far, taken in seat order.
    const replacements = state.opening ? deal!.flowers : (state.wall.replacementsDrawn ?? 0);
    const stacks = state.opening
      ? wallView({ cut, broken: true, dealSteps: DEAL_STEPS.length, replacements })
      : wallView({ cut, remaining: state.wall.live.length + state.wall.dead.length, replacements });
    const before = seen.current;
    seen.current = { hand: state.handNumber, replacements, stacks };
    // Only when the second of a pair has just gone: the count steps from odd to even.
    if (!before || before.hand !== state.handNumber) return;
    if (replacements !== before.replacements + 1 || replacements % 2 !== 0) return;

    const taken: number[] = [];
    const placed: number[] = [];
    for (let r = 0; r < RING_STACKS; r++) {
      const a = before.stacks[r]!;
      const b = stacks[r]!;
      if (a.top && !b.top) taken.push(r);
      if (a.bottom && !b.bottom) taken.push(r);
      if (!a.loose && b.loose) placed.push(r);
    }
    // The hand that took the second of the pair: in the deal, whoever owns that flower.
    let seat = state.currentSeat;
    if (state.opening) {
      let n = 0;
      for (const p of state.players) { n += p.bonusTiles.length; if (n >= replacements) { seat = p.seat; break; } }
    }
    placed.slice(0, taken.length).forEach((ring, i) => {
      const tile = () => stackEl(ring)?.lastElementChild as HTMLElement | null | undefined;
      const show = () => { const t = tile(); if (t) t.style.visibility = ''; };
      const hide = () => { const t = tile(); if (t) t.style.visibility = 'hidden'; };
      hide();
      playTrip({
        seat,
        side: positionOf(seat),
        pickup: () => centreOf(stackEl(taken[i]!)),
        drop: () => centreOf(tile() ?? stackEl(ring)),
        carry: 'back',
        // The first waits for the hand that has just drawn to clear; the second follows on.
        delay: 700 + i * (TRIP_TOTAL_MS - 350),
        onDrop: show,
        onEnd: show,
      });
    });
  });
}
