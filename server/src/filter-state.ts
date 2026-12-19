/**
 * Per-seat state filtering: what each client is allowed to see.
 * Kept in its own module (no socket.io) so it can be unit-tested.
 */
import type { GameState, Tile, TileId } from '@mahjong/engine';

/**
 * A face-down placeholder tile. The Board renders it face-down regardless of
 * tile identity, so the wind value is arbitrary -- only the count and the fake
 * unique ID matter.
 */
function placeholder(idx: number): Tile {
  return {
    category: 'wind',
    wind: 'east',
    id:   `__hid_${idx}` as unknown as TileId,
  };
}

/**
 * Returns a copy of `state` safe to send to the client at `revealSeat`.
 *
 *  - `revealSeat`'s own concealed tiles are sent in full.
 *  - At HAND_OVER every seat's tiles are sent in full: all hands are shown.
 *  - Every other seat's concealed tiles are replaced with placeholder tiles of
 *    the same count (Board renders them face-down).
 *  - The wall (live and dead) is replaced with placeholders of the same
 *    length: clients only ever need the counts, and the real tiles would give
 *    away what is still to be drawn.
 *  - `lastDrawnTileId` is only sent to the seat whose turn it is (a tile id
 *    names the tile, so it would reveal an opponent's draw).
 *  - The private discardLog is stripped entirely.
 */
export function filterStateForSeat(state: GameState, revealSeat: number): GameState {
  const isHandOver = state.phase === 'HAND_OVER';
  const { lastDrawnTileId, ...rest } = state;
  const ownDraw = state.currentSeat === revealSeat && lastDrawnTileId !== undefined
    ? { lastDrawnTileId }
    : {};

  return {
    ...rest,
    ...ownDraw,
    discardLog: [],
    wall: {
      ...state.wall,
      live: state.wall.live.map((_, i) => placeholder(i)),
      dead: state.wall.dead.map((_, i) => placeholder(state.wall.live.length + i)),
    },
    players: state.players.map((p, i) => {
      if (i === revealSeat)               return p;  // own seat: full tiles
      if (isHandOver)                     return p;  // hand over: everyone revealed
      return { ...p, concealed: p.concealed.map((_, idx) => placeholder(idx)) };
    }),
  };
}
