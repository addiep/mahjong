/**
 * useHandOrder — view-only ordering for a player's concealed hand.
 *
 * Tile order has no bearing on the rules: the engine's `concealed` array stays
 * the source of truth and this hook only decides the on-screen order.
 *
 * The hand is sorted automatically every time its tiles change (draw, claim,
 * discard, new deal). The player may still drag tiles around; that arrangement
 * lasts until the tiles next change.
 */

import { useState } from 'react';
import type { Tile } from '@mahjong/engine';
import { compareTiles } from '../lib/game-helpers';

export interface HandOrder {
  /** The tiles in display order. */
  readonly ordered: Tile[];
  /** Move the tile at `from` to index `to`, preserving the rest. */
  readonly moveTile: (from: number, to: number) => void;
}

export function useHandOrder(tiles: readonly Tile[]): HandOrder {
  /** A dragged arrangement, valid only for the set of tiles it was made with. */
  const [dragged, setDragged] = useState<{ key: string; ids: string[] } | null>(null);
  const key = tiles.map((t) => t.id).sort().join(',');

  const byId = new Map<string, Tile>(tiles.map((t) => [t.id, t]));
  const ordered = dragged?.key === key
    ? dragged.ids.map((id) => byId.get(id)).filter((t): t is Tile => t !== undefined)
    : [...tiles].sort(compareTiles);

  const moveTile = (from: number, to: number) => {
    if (from === to || from < 0 || from >= ordered.length) return;
    const ids: string[] = ordered.map((t) => t.id);
    const [moved] = ids.splice(from, 1);
    if (moved === undefined) return;
    ids.splice(Math.max(0, Math.min(to, ids.length)), 0, moved);
    setDragged({ key, ids });
  };

  return { ordered, moveTile };
}
