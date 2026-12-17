/**
 * Module 2.4 — Action Bar
 *
 * The local player's Claim button, live while the hand is out fetching the next
 * tile (state.reach). Pressing it stops the hand and offers the claims. When the
 * next tile is theirs and they have a claim to weigh, a Deal button sits beside
 * Claim and sends the hand out (it answers 'pass'); with no claim to make, the
 * hand goes out on its own and there is no button.
 *
 * Assisted claim mode shows Claim only when a claim is valid, and then only the
 * valid ones. Without it every claim is always offered, and one the hand cannot
 * support is a false claim (the server decides).
 */

import { useState } from 'react';
import {
  canPung, canKong, canChow, isWinningHand, isSuited, isBarred,
  type Tile, type TileId, type SuitedTile,
  type GameState, type SeatIndex, type ClaimDecision,
} from '@mahjong/engine';
import styles from './ActionBar.module.css';

interface ActionBarProps {
  state: GameState;
  /** The seat of the person at this screen. */
  seat: SeatIndex;
  onIntent: () => void;
  onCancel: () => void;
  onClaim: (seat: SeatIndex, decision: ClaimDecision) => void;
}

/**
 * Find all valid chow tile-pairs from the concealed hand for a given discard.
 * Returns up to three pairs, one per legal sequence pattern.
 */
function chowOptions(concealed: readonly Tile[], discard: Tile): [TileId, TileId][] {
  if (!isSuited(discard)) return [];
  const d = discard as SuitedTile;
  const patterns: [number, number][] = [
    [d.value - 2, d.value - 1],
    [d.value - 1, d.value + 1],
    [d.value + 1, d.value + 2],
  ];
  const result: [TileId, TileId][] = [];
  for (const [v1, v2] of patterns) {
    if (v1 < 1 || v2 > 9) continue;
    const t1 = concealed.find(
      t => isSuited(t) && (t as SuitedTile).suit === d.suit && (t as SuitedTile).value === v1,
    );
    const t2 = concealed.find(
      t => isSuited(t) && (t as SuitedTile).suit === d.suit && (t as SuitedTile).value === v2,
    );
    if (t1 && t2) result.push([t1.id, t2.id]);
  }
  return result;
}

/** "3-4-5" label for a chow button, showing the full sorted sequence. */
function chowLabel(id1: TileId, id2: TileId, concealed: readonly Tile[], discard: Tile): string {
  const t1 = concealed.find(t => t.id === id1);
  const t2 = concealed.find(t => t.id === id2);
  if (!t1 || !t2 || !isSuited(t1) || !isSuited(t2) || !isSuited(discard)) return '';
  const vals = [
    (t1 as SuitedTile).value,
    (t2 as SuitedTile).value,
    (discard as SuitedTile).value,
  ].sort((a, b) => a - b);
  return vals.join('-');
}

export function ActionBar({ state, seat, onIntent, onCancel, onClaim }: ActionBarProps) {
  const { phase, claimWindow, robbingKong, players, config, currentSeat, discardPool, reach } = state;
  // The window in which Chow was pressed with more than one way to make it.
  const [chowFor, setChowFor] = useState<number | null>(null);

  const robbing = phase === 'ROBBING_KONG';
  const responses = robbing ? robbingKong?.responses
    : phase === 'CLAIM_WINDOW' ? claimWindow?.responses : undefined;
  const me = players[seat];
  const tile = robbing ? robbingKong?.tile : discardPool[discardPool.length - 1];
  const barred = isBarred(state, seat);

  // Their own hand has set off, so they have let the discard go.
  const dealt = reach?.deal === 'gone' && reach.seat === seat;
  if (!reach || !responses || responses[seat] !== null || !me || !tile || dealt) {
    return barred && phase !== 'HAND_OVER'
      ? <p className={styles.barred}>False claim: you cannot go Mah Jong this deal.</p>
      : null;
  }

  const assisted = config.assistedClaims !== false;
  const nextSeat = (currentSeat + 1) % config.playerCount;
  // A pung or better already in beats any chow.
  const higherClaimIn = responses.some(
    r => r !== null && (r.type === 'pung' || r.type === 'kong' || r.type === 'win'),
  );
  const canW = !barred && isWinningHand([...me.concealed, tile], me.melds, config);
  const canK = !robbing && canKong(me.concealed, tile);
  const canP = !robbing && canPung(me.concealed, tile);
  const chows = !robbing && seat === nextSeat && canChow(me.concealed, tile)
    ? chowOptions(me.concealed, tile) : [];
  const offerChow = chows.length > 0 && !(assisted && higherClaimIn);

  const choosing = reach.choosing.includes(seat);
  if (!choosing) {
    const mayDeal = reach.deal === 'wait' && reach.seat === seat;
    const mayClaim = !assisted || canW || canK || canP || offerChow;
    if (!mayDeal && !mayClaim) return null;
    return (
      <div className={styles.bar}>
        <div className={styles.buttons}>
          {mayDeal && (
            <button type="button" className={`${styles.btn} ${styles.deal}`}
              onClick={() => onClaim(seat, { type: 'pass' })}>
              Deal
            </button>
          )}
          {mayClaim && (
            <button type="button" className={`${styles.btn} ${styles.claim}`} onClick={onIntent}>
              Claim
            </button>
          )}
        </div>
        {barred && <p className={styles.barred}>False claim: no Mah Jong this deal.</p>}
      </div>
    );
  }

  const respond = (decision: ClaimDecision) => { setChowFor(null); onClaim(seat, decision); };
  const chowButtons = chows.map(([id1, id2]) => (
    <button key={id1 + id2} type="button" className={`${styles.btn} ${styles.chow}`}
      onClick={() => respond({ type: 'chow', chowTiles: [id1, id2] })}>
      Chow {chowLabel(id1, id2, me.concealed, tile)}
    </button>
  ));
  const simple = (show: boolean, type: 'win' | 'kong' | 'pung', label: string) => show && (
    <button type="button" className={`${styles.btn} ${styles[type]}`}
      onClick={() => respond({ type })}>
      {label}
    </button>
  );

  // Without assistance Chow is one plain button, so it gives nothing away.
  const pressChow = () => {
    const [first] = chows;
    if (!first) respond({ type: 'chow' });
    else if (chows.length === 1) respond({ type: 'chow', chowTiles: first });
    else setChowFor(reach.id);
  };

  return (
    <div className={styles.bar} role="group" aria-label="Choose your claim">
      <div className={styles.buttons}>
        {simple(!assisted || canW, 'win', 'Mah Jong')}
        {!robbing && simple(!assisted || canK, 'kong', 'Kong')}
        {!robbing && simple(!assisted || canP, 'pung', 'Pung')}
        {assisted && offerChow && chowButtons}
        {!assisted && !robbing && (chowFor === reach.id ? chowButtons : (
          <button type="button" className={`${styles.btn} ${styles.chow}`} onClick={pressChow}>
            Chow
          </button>
        ))}
        <button type="button" className={`${styles.btn} ${styles.pass}`}
          onClick={assisted ? onCancel : () => respond({ type: 'false' })}>
          {assisted ? 'Back' : 'Give up (counts as false)'}
        </button>
      </div>
    </div>
  );
}
