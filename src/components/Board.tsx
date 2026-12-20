/**
 * Module 2.0 -- UI: Board Layout
 *
 * Playtesting round 5 (2026-06-18):
 * - 'X tiles in wall' span removed from DiscardArea: it was partially covered
 *   by wall tiles and the count is not useful during play.
 *
 * Playtesting round 4 (2026-06-18):
 * - Score badge removed from each seat header; the ScoreSidebar already shows
 *   every player's running total -- no need to repeat it on each seat.
 *
 * Playtesting round 3 (2026-06-18):
 * - scores prop: live running totals passed from App and shown in the score
 *   sidebar (was: always showing the engine's player.score which starts at 0
 *   and is never updated).
 *
 * Playtesting round 2 (2026-06-17):
 * - lastEvents prop: the last few game events shown under the score sidebar.
 * - lastDiscardId: always highlights the most recent discard in red.
 *
 * Phase 1 playtest fixes:
 * - drawnTileId, onDeclareWin, bigger tiles.
 * - "Drawn clockwise" label removed.
 *
 * Added kong (2026-06-21):
 * - onAddKong / addKongOptions props threaded through to PlayerHand so the
 *   local player can declare an added kong during DISCARDING.
 *
 * Concealed kong (external codebase review finding 1, 2026-07-09):
 * - onConcealedKong / concealedKongOptions props threaded through the same
 *   way, so the local player can declare a brand-new concealed kong (all
 *   four copies already in hand) as well as promoting an existing pung.
 */

import { type CSSProperties, useMemo, useRef } from 'react';
import type {
  GameState, PlayerState, SeatIndex, Wind, DeclaredMeld, TileId, ClaimDecision,
  KnitMode,
} from '@mahjong/engine';
import {
  STACKS_PER_WALL, dealtTo, diceTotal, wallSeatFor, wallStart, wallView,
} from '@mahjong/engine';
import { OpeningOverlay } from './OpeningOverlay';
import { useDealProgress, type DealProgress } from '../hooks/useDealProgress';
import { Tile } from './Tile';
import { PlayerHand } from './PlayerHand';
import { WallFrame } from './Wall';
import { ActionBar } from './ActionBar';
import { HandReach } from './HandReach';
import { TripHands } from './TripHands';
import { useClaimHand } from '../hooks/useClaimHand';
import { useLooseRestock } from '../hooks/useLooseRestock';
import { useDiscardThrow } from '../hooks/useDiscardThrow';
import { useElementSize } from '../hooks/useElementSize';
import styles from './Board.module.css';

type SeatPosition = 'bottom' | 'right' | 'top' | 'left';

const WIND_LABEL: Record<Wind, string> = {
  east: 'East', south: 'South', west: 'West', north: 'North',
};

function seatPositions(playerCount: number): SeatPosition[] {
  return playerCount === 3
    ? ['bottom', 'right', 'left']
    : ['bottom', 'right', 'top', 'left'];
}

export interface BoardProps {
  readonly state: GameState;
  readonly localSeat?: SeatIndex | undefined;
  readonly onDiscard?: ((tileId: TileId) => void) | undefined;
  readonly onDeclareWin?: (() => void) | undefined;
  readonly onAddKong?: ((tileId: TileId) => void) | undefined;
  readonly addKongOptions?: readonly { tileId: TileId; label: string }[] | undefined;
  readonly onConcealedKong?: ((tileId: TileId) => void) | undefined;
  readonly concealedKongOptions?: readonly { tileId: TileId; label: string }[] | undefined;
  readonly onClaimResponse?: ((seat: SeatIndex, decision: ClaimDecision) => void) | undefined;
  readonly drawnTileId?: TileId | null | undefined;
  readonly lastEvents?: readonly string[] | undefined;
  /** Running totals from App -- indexed by seat number. Used instead of player.score. */
  readonly scores?: readonly number[] | undefined;
  /** Module 5.2 opponent-modelling read-out, shown beneath the scoreboard. */
  readonly onClaimIntent?: (() => void) | undefined;
  readonly onClaimCancel?: (() => void) | undefined;
  /** The local player presses "Throw dice". */
  readonly onThrowDice?: (() => void) | undefined;
  /** Small-window layout (Todo L8): melds beside the hand, narrower sides. */
  readonly compact?: boolean | undefined;
  /** The K / C grouping of the local hand, held by App so it lasts across deals. */
  readonly knitView?: KnitMode | null | undefined;
  readonly onKnitViewChange?: ((view: KnitMode | null) => void) | undefined;
}

/**
 * Whose turn it looks like. The game's current seat only moves once the drawn tile is in hand, but
 * the next player's hand starts reaching for it as soon as the discard is down, so the outline
 * follows the reaching hand.
 */
function turnSeat(state: GameState): SeatIndex {
  const r = state.reach;
  return r && state.phase !== 'HAND_OVER' ? r.seat : state.currentSeat;
}

export function Board({
  state,
  localSeat,
  onDiscard,
  onDeclareWin,
  onAddKong,
  addKongOptions,
  onConcealedKong,
  concealedKongOptions,
  onClaimResponse,
  onClaimIntent,
  onClaimCancel,
  drawnTileId,
  lastEvents,
  scores,
  onThrowDice,
  compact = false,
  knitView,
  onKnitViewChange,
}: BoardProps) {
  const { players, config, currentSeat, phase } = state;
  const base = localSeat ?? currentSeat;
  const opening = state.opening;
  const positions = seatPositions(config.playerCount);
  const positionOf = (seat: number): SeatPosition =>
    positions[(seat - base + config.playerCount) % config.playerCount] ?? 'bottom';
  const deal = useDealProgress(state, positionOf);
  useClaimHand(state, positionOf);
  useLooseRestock(state, positionOf, deal);
  useDiscardThrow(state);

  const seatByPosition = new Map<SeatPosition, PlayerState>();
  for (const player of players) {
    const offset = (player.seat - base + config.playerCount) % config.playerCount;
    const position = positions[offset];
    if (position) seatByPosition.set(position, player);
  }

  const renderSeat = (position: SeatPosition) => {
    const player = seatByPosition.get(position);
    if (!player) return <div className={styles.seatEmpty} aria-hidden="true" />;
    const isInteractive = player.seat === base;
    const isDiscarding =
      !opening && isInteractive && phase === 'DISCARDING' && player.seat === currentSeat;
    return (
      <SeatPanel
        player={player}
        position={position}
        pending={opening ? pendingHand(state, player, deal) : undefined}
        isCurrent={opening ? player.seat === opening.thrower && !deal : player.seat === turnSeat(state)}
        faceDown={player.seat !== base}
        interactive={isInteractive}
        isDiscarding={isDiscarding}
        onDiscard={isInteractive ? onDiscard : undefined}
        onDeclareWin={isDiscarding ? onDeclareWin : undefined}
        onAddKong={isDiscarding ? onAddKong : undefined}
        addKongOptions={isDiscarding ? addKongOptions : undefined}
        onConcealedKong={isDiscarding ? onConcealedKong : undefined}
        concealedKongOptions={isDiscarding ? concealedKongOptions : undefined}
        drawnTileId={isInteractive ? drawnTileId : undefined}
        compact={compact}
        knitView={knitView}
        // Both hands must be fully concealed, so a meld rules them out.
        onKnitViewChange={
          config.knittingEnabled && player.melds.length === 0 ? onKnitViewChange : undefined
        }
      />
    );
  };

  return (
    <div
      className={styles.board}
      data-players={config.playerCount}
      data-compact={compact || undefined}
      role="group"
      aria-label={`Mah Jong table, ${config.playerCount} players`}
    >
      <ScoreSidebar
        players={players}
        prevailingWind={state.prevailingWind}
        handNumber={state.handNumber}
        lastEvents={lastEvents}
        scores={scores}
      />

      <div className={styles.slotTop}>{renderSeat('top')}</div>
      <div className={styles.slotLeft}>{renderSeat('left')}</div>
      <div className={styles.slotRight}>{renderSeat('right')}</div>

      <div className={styles.slotCentre}>
        <DiscardArea
          state={state}
          compact={compact}
          deal={deal}
          localSeat={localSeat}
          base={base}
          onThrowDice={onThrowDice}
        />
      </div>

      <div className={styles.slotBottom}>
        {renderSeat('bottom')}
        {onClaimResponse && onClaimIntent && onClaimCancel && localSeat !== undefined && !opening && (
          // Keeps its height, so the table does not jump as the button comes and goes.
          <div className={styles.claimSlot}>
            <ActionBar state={state} seat={localSeat} onClaim={onClaimResponse}
              onIntent={onClaimIntent} onCancel={onClaimCancel} />
          </div>
        )}
      </div>
      <HandReach state={state} positionOf={positionOf} />
      <TripHands />
    </div>
  );
}

// --- The hand while it is being dealt -----

interface PendingHand {
  /** The hand's places; a flower sits in one until it is replaced. */
  readonly hand:  readonly PlayerState['concealed'][number][];
  /** How many of those places are filled. */
  readonly held:  number;
  readonly bonus: PlayerState['bonusTiles'];
  /** From here on the places are empty: their flowers are laid out and not yet replaced. */
  readonly gapFrom: number;
}

function pendingHand(state: GameState, player: PlayerState, deal: DealProgress | null): PendingHand {
  // Flowers are replaced in seat order, East's first.
  const before = state.players.slice(0, player.seat).reduce((n, p) => n + p.bonusTiles.length, 0);
  const count = player.bonusTiles.length;
  const done = Math.max(0, Math.min(count, (deal?.flowers ?? 0) - before));
  const kept = player.concealed.length - count;
  const hand = player.concealed.map((tile, i) =>
    i < kept + done ? tile : player.bonusTiles[i - kept]!);
  // Once everyone's flowers are out they lie exposed, and the places they left stay empty
  // until each hand has brought its replacement.
  const out = deal?.out ?? false;
  return {
    hand,
    held: deal ? dealtTo(player.seat, deal.landed) : 0,
    bonus: out ? player.bonusTiles : [],
    gapFrom: out ? kept + done : hand.length,
  };
}

// --- Seat panel -----

function SeatPanel({
  player, position, isCurrent, faceDown, interactive, isDiscarding,
  onDiscard, onDeclareWin, onAddKong, addKongOptions,
  onConcealedKong, concealedKongOptions, drawnTileId, compact,
  knitView, onKnitViewChange, pending,
}: {
  /** Set during the opening: what is in the hand and set aside so far. */
  pending?: PendingHand | undefined;
  player: PlayerState;
  position: SeatPosition;
  isCurrent: boolean;
  faceDown: boolean;
  interactive: boolean;
  isDiscarding?: boolean | undefined;
  onDiscard?: ((tileId: TileId) => void) | undefined;
  onDeclareWin?: (() => void) | undefined;
  onAddKong?: ((tileId: TileId) => void) | undefined;
  addKongOptions?: readonly { tileId: TileId; label: string }[] | undefined;
  onConcealedKong?: ((tileId: TileId) => void) | undefined;
  concealedKongOptions?: readonly { tileId: TileId; label: string }[] | undefined;
  drawnTileId?: TileId | null | undefined;
  compact: boolean;
  knitView?: KnitMode | null | undefined;
  onKnitViewChange?: ((view: KnitMode | null) => void) | undefined;
}) {
  const vertical = position === 'left' || position === 'right';
  // Compact layout: smaller side hands, so they clear the score panel above.
  const handSize = position === 'bottom' ? 68 : compact && vertical ? 40 : 50;

  const bonusTiles = pending ? pending.bonus : player.bonusTiles;
  const handBlock = pending ? (
    // Every place is laid out from the start, so nothing moves as tiles arrive.
    <div
      className={`${styles.hand} ${vertical ? styles.handVertical : ''}`}
      // Your own hand leaves room for the buttons that appear above it in play.
      style={{ justifyContent: 'center', paddingTop: interactive ? 30 : undefined }}
    >
      {pending.hand.map((tile, i) => (
        <span
          key={i}
          data-slot={`${player.seat}-${i}`}
          style={{ display: 'flex', visibility: i < pending.held && i < pending.gapFrom ? 'visible' : 'hidden' }}
        >
          <Tile tile={tile} size={handSize} faceDown={faceDown} />
        </span>
      ))}
    </div>
  ) : interactive && !faceDown ? (
    <PlayerHand
      tiles={player.concealed}
      size={handSize}
      isDiscarding={isDiscarding}
      onDiscard={onDiscard}
      onDeclareWin={onDeclareWin}
      onAddKong={onAddKong}
      addKongOptions={addKongOptions}
      onConcealedKong={onConcealedKong}
      concealedKongOptions={concealedKongOptions}
      drawnTileId={drawnTileId}
      knitView={knitView}
      onKnitViewChange={onKnitViewChange}
    />
  ) : (
    <div className={`${styles.hand} ${vertical ? styles.handVertical : ''}`}>
      {player.concealed.map((tile) => (
        <Tile key={tile.id} tile={tile} size={handSize} faceDown={faceDown} />
      ))}
    </div>
  );

  const exposedBlock = (player.melds.length > 0 || bonusTiles.length > 0) ? (
    <div className={styles.melds}>
      {player.melds.map((meld, i) => (
        <MeldGroup key={i} meld={meld} size={handSize - 10} />
      ))}
      {bonusTiles.length > 0 && (
        <div className={styles.bonus} title="Flowers and seasons">
          {bonusTiles.map((tile) => (
            <Tile key={tile.id} tile={tile} size={handSize - 10} />
          ))}
        </div>
      )}
    </div>
  ) : null;

  const exposedAbove = position === 'bottom' || position === 'top';

  return (
    <section
      className={`${styles.seat} ${styles[`seat_${position}`]} ${isCurrent ? styles.seatActive : ''}`}
      aria-label={`${player.name}${isCurrent ? ', current turn' : ''}`}
      data-seat={player.seat}
    >
      <header className={styles.seatHeader}>
        <span className={styles.windBadge}>{WIND_LABEL[player.seatWind][0]}</span>
        <span className={styles.seatName}>{player.name}</span>
      </header>

      {!exposedAbove
        ? (<>{handBlock}{exposedBlock}</>)
        : compact
          ? (<div className={styles.handRow}>{exposedBlock}{handBlock}</div>)
          : (<>{exposedBlock}{handBlock}</>)}
    </section>
  );
}

function MeldGroup({ meld, size }: { meld: DeclaredMeld; size: number }) {
  const concealed = meld.type === 'concealed_kong';
  return (
    <div className={styles.meld} title={meld.type.replace('_', ' ')} data-meld>
      {meld.tiles.map((tile, i) => (
        <span key={tile.id} data-meld-tile={tile.id} style={{ display: 'flex' }}>
          <Tile
            tile={tile}
            size={size}
            faceDown={concealed && (i === 0 || i === meld.tiles.length - 1)}
          />
        </span>
      ))}
    </div>
  );
}

// --- Central table: wall + discard pool (Module 2.3) -----

function hashFloat(str: string, salt: number): number {
  let h = (2166136261 ^ salt) >>> 0;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

const DISCARD_TILE = 46;
const CELL_W = 62;
const CELL_H = 66;
const BBOX_W = 42;
const BBOX_H = 52;
// Most discards a hand can produce: 136 playing tiles less four hands of 13.
const MAX_DISCARDS = 84;

interface Grid { cols: number; rows: number; scale: number; }

/**
 * Full layout: the usual roomy cells, unless the discards would not all fit.
 * Compact (or overflowing): tighter cells, scaled so that a whole hand's worth
 * fits, so tiles never stack and never change size part-way through a hand.
 */
function discardGrid(w: number, h: number, count: number, compact: boolean): Grid {
  const cols = Math.max(1, Math.floor(w / CELL_W));
  const rows = Math.max(1, Math.floor(h / CELL_H));
  if (!compact && count <= cols * rows) return { cols, rows, scale: 1 };

  const need = Math.max(MAX_DISCARDS, count);
  let scale = 1;
  for (;;) {
    const c = Math.max(1, Math.floor(w / ((BBOX_W + 4) * scale)));
    const r = Math.max(1, Math.floor(h / ((BBOX_H + 2) * scale)));
    if (c * r >= need || scale <= 0.4) return { cols: c, rows: r, scale };
    scale -= 0.02;
  }
}

/** The grid's cells in a fixed shuffled order (each tile index picks one). */
function cellOrder(cols: number, rows: number): Array<[number, number]> {
  const cells: Array<{ cell: [number, number]; key: number }> = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) cells.push({ cell: [c, r], key: hashFloat(`${c}-${r}`, 7) });
  }
  return cells.sort((a, b) => a.key - b.key).map(x => x.cell);
}

function discardStyle(
  id: string, index: number, grid: Grid, order: ReadonlyArray<[number, number]>, w: number, h: number,
): CSSProperties {
  const { cols, rows, scale } = grid;
  const [c, r] = order[index % order.length] ?? [0, 0];
  const cw = w / cols;
  const ch = h / rows;
  const maxJx = Math.max(0, (cw - BBOX_W * scale) / 2);
  const maxJy = Math.max(0, (ch - BBOX_H * scale) / 2);
  const left = (c + 0.5) * cw + (hashFloat(id, 1) * 2 - 1) * maxJx;
  const top = (r + 0.5) * ch + (hashFloat(id, 2) * 2 - 1) * maxJy;
  const rot = (hashFloat(id, 3) * 2 - 1) * 10;
  return { left: `${left}px`, top: `${top}px`, ['--rot' as string]: `${rot}deg` } as CSSProperties;
}

function DiscardArea({ state, compact, deal, localSeat, base, onThrowDice }: {
  state: GameState;
  compact: boolean;
  deal: DealProgress | null;
  localSeat: SeatIndex | undefined;
  base: SeatIndex;
  onThrowDice?: (() => void) | undefined;
}) {
  const { discardPool, wall, opening, wallCut } = state;
  const poolRef = useRef<HTMLDivElement>(null);
  const { w, h } = useElementSize(poolRef);
  const grid = discardGrid(w, h, discardPool.length, compact);
  const order = useMemo(() => cellOrder(grid.cols, grid.rows), [grid.cols, grid.rows]);
  const current = state.players.find((p) => p.seat === (opening?.thrower ?? turnSeat(state)));

  // Screen side (0 top, 1 right, 2 bottom, 3 left) East's wall is on.
  const eastSide = (2 - ((0 - base + 4) % 4) + 4) % 4;
  const stacks = wallView(
    opening
      ? { cut: wallCut, broken: deal?.broken ?? false, dealSteps: deal?.taken ?? 0, replacements: deal?.flowers ?? 0 }
      : { cut: wallCut, remaining: wall.live.length + wall.dead.length, replacements: wall.replacementsDrawn ?? 0 },
  );
  // Once a throw is in, pick out what it chose: the wall, then the stacks counted.
  let counted: Set<number> | undefined;
  if (opening?.stage === 'rolled' && opening.dice) {
    const total = diceTotal(opening.dice);
    const seat = opening.round === 1 ? wallSeatFor(total) : opening.thrower;
    const length = opening.round === 1 ? STACKS_PER_WALL : total;
    counted = new Set(Array.from({ length }, (_, i) => wallStart(seat) + i));
  }

  const lastDiscardId = discardPool[discardPool.length - 1]?.id;

  // Discard visibility (MJrules.md "Discard Visibility"): default is a face-up
  // pool. In hard mode (config.discardsVisible === false) only the tile just
  // played stays visible, and only while the claim window is open on it --
  // once the window closes it joins the face-down pool like the rest.
  const revealTile = (tileId: string) =>
    state.config.discardsVisible ||
    (tileId === lastDiscardId && state.phase === 'CLAIM_WINDOW');

  return (
    <div className={styles.centre}>
      <div className={styles.wallInfo}>
        <span className={styles.turnInfo}>
          {current ? `${current.name}` : '—'} · {opening ? 'opening' : state.phase.toLowerCase().replace(/_/g, ' ')}
        </span>
      </div>

      <WallFrame stacks={stacks} eastSide={eastSide} counted={counted}>
        {opening && (
          <OpeningOverlay
            state={state}
            localSeat={localSeat}
            throwFrom={seatPositions(state.config.playerCount)[
              (opening.thrower - base + state.config.playerCount) % state.config.playerCount
            ] ?? 'bottom'}
            onThrow={onThrowDice}
          />
        )}
        <div ref={poolRef} className={styles.discardPool} aria-label={`${discardPool.length} tiles discarded`}>
          {w > 0 && discardPool.map((tile, i) => (
            <div key={tile.id} data-discard={tile.id} className={styles.discardTile} style={discardStyle(tile.id, i, grid, order, w, h)}>
              <Tile
                tile={tile}
                size={Math.round(DISCARD_TILE * grid.scale)}
                faceDown={!revealTile(tile.id)}
                highlight={tile.id === lastDiscardId ? 'red' : undefined}
              />
            </div>
          ))}
        </div>
      </WallFrame>
    </div>
  );
}

// --- Score sidebar -----

function ScoreSidebar({
  players, prevailingWind, handNumber, lastEvents, scores,
}: {
  players: readonly PlayerState[];
  prevailingWind: Wind;
  handNumber: number;
  lastEvents?: readonly string[] | undefined;
  scores?: readonly number[] | undefined;
}) {
  return (
    <aside className={styles.scorePanel}>
      <div className={styles.scoreHead}>
        <span>Hand {handNumber + 1}</span>
        <span>{WIND_LABEL[prevailingWind]} round</span>
      </div>
      <ul className={styles.scoreList}>
        {players.map((p) => (
          <li key={p.seat}>
            <span>{p.name}</span>
            <span>{scores?.[p.seat] ?? p.score}</span>
          </li>
        ))}
      </ul>
      {lastEvents && lastEvents.length > 0 && (
        <div className={styles.lastEvent}>
          {lastEvents.map((e, i) => <div key={i}>{e}</div>)}
        </div>
      )}
    </aside>
  );
}

export default Board;
