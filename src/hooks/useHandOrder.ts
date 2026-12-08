/**
 * useHandOrder — view-only ordering for a player's concealed hand.
 *
 * Tile order has no bearing on the rules: the engine's `concealed` array stays
 * the source of truth and this hook only decides the on-screen order.
 *
 * The hand is sorted automatically every time its tiles change (draw, claim,
 * discard, new deal). The player may still drag tiles around; that arrangement
 * lasts until the tiles next change.
 *
 * With knitting or crocheting view on (the K and C buttons), the tiles are laid
 * out in groups instead, with `groupStarts` marking where to leave a gap.
 */

import { useRef, useState } from 'react';
import { knitGroups, type KnitMode, type SuitPair, type Tile } from '@mahjong/engine';
import { compareTiles } from '../lib/game-helpers';

export interface HandOrder {
  /** The tiles in display order. */
  readonly ordered: Tile[];
  /** Move the tile at `from` to index `to`, preserving the rest. */
  readonly moveTile: (from: number, to: number) => void;
  /** Ids of tiles that begin a new group (never the first tile). */
  readonly groupStarts: ReadonlySet<string>;
}

export function useHandOrder(tiles: readonly Tile[], mode: KnitMode | null = null): HandOrder {
  /** A dragged arrangement, valid only for the set of tiles it was made with. */
  const [dragged, setDragged] = useState<{ key: string; ids: string[] } | null>(null);
  const key = `${mode}:${tiles.map((t) => t.id).sort().join(',')}`;
  /** The knitting suits last shown, so a tie does not swap them. */
  const suits = useRef<SuitPair | undefined>(undefined);

  const sorted = [...tiles].sort(compareTiles);
  const grouped = mode ? knitGroups(sorted, mode, suits.current) : null;
  suits.current = grouped?.suits;

  const byId = new Map<string, Tile>(tiles.map((t) => [t.id, t]));
  const isDragged = dragged?.key === key;
  const ordered = isDragged
    ? dragged.ids.map((id) => byId.get(id)).filter((t): t is Tile => t !== undefined)
    : grouped?.groups.flat() ?? sorted;
  // A hand dragged out of its grouping is shown without gaps.
  const groupStarts = new Set<string>(
    isDragged ? [] : grouped?.groups.slice(1).map((g) => g[0]!.id),
  );

  const moveTile = (from: number, to: number) => {
    if (from === to || from < 0 || from >= ordered.length) return;
    const ids: string[] = ordered.map((t) => t.id);
    const [moved] = ids.splice(from, 1);
    if (moved === undefined) return;
    ids.splice(Math.max(0, Math.min(to, ids.length)), 0, moved);
    setDragged({ key, ids });
  };

  return { ordered, moveTile, groupStarts };
}
