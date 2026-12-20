import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildWall, createGameState, DEFAULT_CONFIG, type GameState, type TileId } from '@mahjong/engine';
import { filterStateForSeat } from './filter-state.js';

function freshState(deadWall: boolean): GameState {
  const deal = buildWall(4, deadWall);
  return createGameState({ ...DEFAULT_CONFIG, deadWall }, deal, ['A', 'B', 'C', 'D']);
}

const isHidden = (id: string) => id.startsWith('__hid_');

for (const deadWall of [true, false]) {
  test(`wall tiles are hidden, counts kept (deadWall=${deadWall})`, () => {
    const state = freshState(deadWall);
    const out = filterStateForSeat(state, 0);
    assert.equal(out.wall.live.length, state.wall.live.length);
    assert.equal(out.wall.dead.length, state.wall.dead.length);
    assert.ok(out.wall.live.every(t => isHidden(t.id)));
    assert.ok(out.wall.dead.every(t => isHidden(t.id)));
    assert.equal(out.wall.replacementsDrawn, state.wall.replacementsDrawn);
    // The input is untouched.
    assert.ok(state.wall.live.every(t => !isHidden(t.id)));
  });
}

test('own hand is full, opponents hidden, until HAND_OVER', () => {
  const state = freshState(true);
  const out = filterStateForSeat(state, 1);
  assert.deepEqual(out.players[1]!.concealed, state.players[1]!.concealed);
  assert.ok(out.players[0]!.concealed.every(t => isHidden(t.id)));
  const over = filterStateForSeat({ ...state, phase: 'HAND_OVER' }, 1);
  assert.deepEqual(over.players[0]!.concealed, state.players[0]!.concealed);
  assert.ok(over.wall.live.every(t => isHidden(t.id)));
});

test('lastDrawnTileId is only sent to the seat whose turn it is', () => {
  const id = 'bamboo-3-1' as unknown as TileId;
  const state: GameState = { ...freshState(true), currentSeat: 2, lastDrawnTileId: id };
  assert.equal(filterStateForSeat(state, 2).lastDrawnTileId, id);
  assert.equal(filterStateForSeat(state, 0).lastDrawnTileId, undefined);
  assert.ok(!('lastDrawnTileId' in filterStateForSeat(state, 0)));
});

test('discard log is stripped', () => {
  const state = freshState(true);
  assert.deepEqual(filterStateForSeat(state, 0).discardLog, []);
});
