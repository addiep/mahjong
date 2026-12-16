/**
 * Steps the screen through the deal once the server says it has started: the
 * loose tiles are set out, then each packet of tiles flies from the wall to its
 * hand, then any flowers are set aside and replaced. The server waits the same
 * length of time (OPENING_MS) before play begins.
 */

import { useEffect, useState } from 'react';
import {
  DEAL_STEPS, OPENING_MS, breakStack, dealtTo, looseStacks, ordinalStack, type GameState,
} from '@mahjong/engine';
import { flyTile } from '../lib/flight';

export interface DealProgress {
  /** The loose tiles have been lifted out, leaving the break. */
  readonly broken: boolean;
  /** Packets that have left the wall. */
  readonly taken: number;
  /** Packets that have reached their hands. */
  readonly landed: number;
  /** Flowers and seasons set aside and replaced so far. */
  readonly flowers: number;
}

const START: DealProgress = { broken: false, taken: 0, landed: 0, flowers: 0 };

const stackEl = (ring: number) => document.querySelector(`[data-ring="${ring}"]`);
const slotEl = (seat: number, i: number) => document.querySelector(`[data-slot="${seat}-${i}"]`);

/** Null unless the deal is being shown. */
export function useDealProgress(state: GameState): DealProgress | null {
  const dealing = state.opening?.stage === 'deal';
  const [progress, setProgress] = useState<DealProgress>(START);

  useEffect(() => {
    const cut = state.wallCut;
    if (!dealing || !cut) return;
    setProgress(START);
    const timers: number[] = [];
    const at = (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms));

    at(OPENING_MS.wallBreak * 0.3, () => {
      const from = stackEl(breakStack(cut));
      looseStacks(cut).forEach((ring, i) => flyTile(from, stackEl(ring), i * 120));
    });
    at(OPENING_MS.wallBreak * 0.3 + OPENING_MS.flight + 120,
      () => setProgress(p => ({ ...p, broken: true })));

    DEAL_STEPS.forEach((step, n) => {
      const t = OPENING_MS.wallBreak + n * OPENING_MS.dealStep;
      at(t, () => {
        const held = dealtTo(step.seat, n);
        step.tiles.forEach((ordinal, i) => flyTile(
          stackEl(ordinalStack(cut, ordinal)), slotEl(step.seat, held + i), i * 15));
        setProgress(p => ({ ...p, broken: true, taken: n + 1 }));
      });
      at(t + OPENING_MS.flight, () => setProgress(p => ({ ...p, landed: n + 1 })));
    });

    // Flowers, East's first: each is put down and a replacement flies in.
    let flower = 0;
    const dealtEnd = OPENING_MS.wallBreak + DEAL_STEPS.length * OPENING_MS.dealStep;
    state.players.forEach((player) => {
      const count = player.bonusTiles.length;
      for (let i = 0; i < count; i++) {
        const done = ++flower;
        const slot = player.concealed.length - count + i;
        at(dealtEnd + (done - 1) * OPENING_MS.flower, () => {
          // The first two replacements are the loose tiles, then the far end.
          const ring = looseStacks(cut)[done - 1] ?? looseStacks(cut)[1];
          flyTile(stackEl(ring), slotEl(player.seat, slot));
        });
        at(dealtEnd + (done - 1) * OPENING_MS.flower + OPENING_MS.flight,
          () => setProgress(p => ({ ...p, flowers: done })));
      }
    });

    return () => timers.forEach(window.clearTimeout);
    // The hands and the cut are fixed for the whole deal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dealing, state.handNumber]);

  return dealing ? progress : null;
}
