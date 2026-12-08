/**
 * Module 2.5 — Score Panel
 *
 * Shown at HAND_OVER. Every player's hand is shown, one block each: the winner
 * first with the full score breakdown, then the others in seat order with a
 * one-line summary of their points. Bonus-tile points are inside each hand
 * score. Settlement (traditional paying only) and running totals follow. On a
 * draw the hands are shown without points and the totals are unchanged.
 */
import type {
  ScoreResult,
  SeatIndex,
  ExposedMeldScoreResult,
  PlayerHandPayload,
  ScoredGroup,
  SettlementResult,
  Tile as TileData,
  DeclaredMeld,
  TileId,
} from '@mahjong/engine';
import { Tile as TileView } from './Tile';
import { compareTiles } from '../lib/game-helpers';
import styles from './ScorePanel.module.css';

// ─── Exported interfaces ──────────────────────────────────────────────────────

export interface WinnerHandInfo {
  /** All concealed tiles (includes the winning tile). */
  readonly concealed: readonly TileData[];
  /** Declared melds. */
  readonly melds: readonly DeclaredMeld[];
  /** Flowers and seasons set aside. */
  readonly bonusTiles: readonly TileData[];
  /** ID of the tile that completed the hand, highlighted gold. */
  readonly winningTileId: TileId | null;
}

export interface ScorePanelProps {
  winnerName: string | null;
  result: ScoreResult | null;
  winnerSeat: SeatIndex | null;
  hands: readonly PlayerHandPayload[];
  /** The seat of the player looking at the panel, marked "(you)". */
  viewerSeat: SeatIndex;
  /** Indexed by seat: runningTotals[seat] is that seat's player. */
  runningTotals: { name: string; total: number }[];
  /** Winner's hand tiles for display; null for a draw. */
  winnerHand: WinnerHandInfo | null;
  /**
   * Todo F: who paid whom this hand. Null under the default 'pool' paying
   * system and on a draw -- the section is then not rendered at all.
   */
  settlement?: SettlementResult | null;
  onNewHand: () => void;
}

// ─── Hand layout ──────────────────────────────────────────────────────

interface DisplayGroup {
  readonly tiles: readonly TileData[];
  /** Tile shown face down to mark a concealed pung or kong. */
  readonly faceDownId: TileId | null;
}

function displayGroup(g: ScoredGroup, winningTileId: TileId | null): DisplayGroup {
  const tiles = [...g.tiles].sort(compareTiles);
  const markConcealed = g.concealed && (g.kind === 'pung' || g.kind === 'kong');
  // Never hide the winning tile: it stays visible with its gold border.
  const hidden = markConcealed ? tiles.find(t => t.id !== winningTileId) : undefined;
  return { tiles, faceDownId: hidden?.id ?? null };
}

/**
 * The winner's tiles split into the sets that were scored. Hands with no sets
 * (seven pairs and the like) fall back to melds plus the rest in sorted order.
 */
function winnerGroups(hand: WinnerHandInfo, result: ScoreResult | null): DisplayGroup[] {
  if (result && result.groups.length > 0) {
    return result.groups.map(g => displayGroup(g, hand.winningTileId));
  }
  const melds = hand.melds.map(m => ({
    tiles: m.tiles,
    faceDownId: m.type === 'concealed_kong' ? m.tiles[0]?.id ?? null : null,
  }));
  return hand.concealed.length > 0
    ? [...melds, { tiles: [...hand.concealed].sort(compareTiles), faceDownId: null }]
    : melds;
}

/** The scorer gives one line per bonus tile; show them as a single line. */
function mergeBonusLines(lines: ScoreResult['lines']): ScoreResult['lines'] {
  const isBonusLine = (label: string) => label === 'flower' || label === 'season';
  const bonus = lines.filter(l => isBonusLine(l.label));
  if (bonus.length === 0) return lines;
  const points = bonus.reduce((sum, l) => sum + l.points, 0);
  return [...lines.filter(l => !isBonusLine(l.label)), { label: 'flowers & seasons', points }];
}

/** One line saying where a non-winner's points and doublings came from. */
function summary(score: ExposedMeldScoreResult): string {
  if (score.lines.length === 0) return 'Nothing scoring.';
  const points = mergeBonusLines(score.lines).map(l => `${l.label} ${l.points}`);
  const doubles = score.doublingLines.map(d => `×${Math.pow(2, d.doublings)} ${d.label}`);
  const text = [...points, ...doubles].join(' · ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function HandTiles({ groups, bonusTiles, winningTileId }: {
  groups: readonly DisplayGroup[];
  bonusTiles: readonly TileData[];
  winningTileId: TileId | null;
}) {
  return (
    <div className={styles.handTiles}>
      {groups.map((group, i) => (
        <div key={i} className={styles.meld}>
          {group.tiles.map((tile) => (
            <TileView
              key={tile.id}
              tile={tile}
              size={TILE_SIZE}
              faceDown={tile.id === group.faceDownId}
              highlight={tile.id === winningTileId ? 'gold' : undefined}
            />
          ))}
        </div>
      ))}
      {bonusTiles.length > 0 && (
        <div className={`${styles.meld} ${styles.bonusGroup}`}>
          {bonusTiles.map((tile) => (
            <TileView key={tile.id} tile={tile} size={TILE_SIZE - 4} />
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Component ────────────────────────────────────────────────────────────────

const TILE_SIZE = 40;

export function ScorePanel({
  winnerName,
  result,
  winnerSeat,
  hands,
  viewerSeat,
  runningTotals,
  winnerHand,
  settlement,
  onNewHand,
}: ScorePanelProps) {
  const isDraw = winnerName === null && result === null;

  const winner = hands.find(h => h.seat === winnerSeat);
  const others = hands.filter(h => h.seat !== winnerSeat);

  const heading = (h: PlayerHandPayload, points: number | null, isWinner = false) => (
    <div className={styles.handHeading}>
      <span>
        <strong>{h.name}</strong>
        {h.seat === viewerSeat ? ' (you)' : ''}
        <span className={styles.wind}> {h.seatWind}{isWinner ? ' · winner' : ''}</span>
      </span>
      {points !== null && <strong>{points} pts</strong>}
    </div>
  );

  // Seat -> display name. runningTotals is indexed by seat (both call sites
  // build it with `state.players.map`), so it doubles as the seat-name table.
  const seatName = (seat: SeatIndex | number): string =>
    runningTotals[seat]?.name ?? `Seat ${seat}`;

  const toWinner = settlement?.payments.filter(p => p.reason === 'to-winner') ?? [];
  const betweenLosers = settlement?.payments.filter(p => p.reason === 'between-losers') ?? [];

  return (
    <div className={styles.overlay}>
      <div className={styles.panel}>

        {/* Title */}
        <h2 className={styles.title}>
          {winnerName ? `${winnerName} wins!` : 'Draw — wall exhausted'}
        </h2>

        {isDraw && (
          <p className={styles.drawNote}>No winner this hand. Scores are unchanged.</p>
        )}

        {/* ── Winner: hand and full breakdown ── */}
        {winnerHand && (
          <div className={`${styles.handBlock} ${styles.winnerBlock}`}>
            {winner && heading(winner, result?.total ?? null, true)}
            <HandTiles
              groups={winnerGroups(winnerHand, result)}
              bonusTiles={winnerHand.bonusTiles}
              winningTileId={winnerHand.winningTileId}
            />
        {/* ── Winning hand score breakdown ── */}
        {result && (
          <div className={styles.handScore}>
            {result.specialHand && (
              <div className={styles.specialHand}>{result.specialHand}</div>
            )}

            {result.lines.length > 0 && (
              <table className={styles.table}>
                <tbody>
                  {mergeBonusLines(result.lines).map((l, i) => (
                    <tr key={i}>
                      <td className={styles.labelCell}>{l.label}</td>
                      <td className={styles.numCell}>{l.points}</td>
                    </tr>
                  ))}
                  <tr className={styles.subtotalRow}>
                    <td>Base total</td>
                    <td>{result.basePoints}</td>
                  </tr>
                </tbody>
              </table>
            )}

            {result.doublingLines.length > 0 && (
              <table className={styles.table}>
                <tbody>
                  {result.doublingLines.map((d, i) => (
                    <tr key={i}>
                      <td className={styles.labelCell}>{d.label}</td>
                      <td className={styles.numCell}>×{Math.pow(2, d.doublings)}</td>
                    </tr>
                  ))}
                  <tr className={styles.subtotalRow}>
                    <td>Total multiplier</td>
                    <td>×{Math.pow(2, result.doublings)}</td>
                  </tr>
                </tbody>
              </table>
            )}

            {result.isLimitHand && !result.specialHand && (
              <div className={styles.limitNote}>Capped at limit</div>
            )}

            <div className={styles.handTotal}>
              Hand score: <strong>{result.total}</strong>
            </div>
          </div>
        )}
          </div>
        )}

        {/* ── Everyone else (all four on a draw) ── */}
        {others.map(h => (
          <div key={h.seat} className={styles.handBlock}>
            {heading(h, isDraw ? null : h.score.total)}
            <HandTiles
              groups={h.score.groups.map(g => displayGroup(g, null))}
              bonusTiles={h.bonusTiles}
              winningTileId={null}
            />
            {!isDraw && <div className={styles.summary}>{summary(h.score)}</div>}
          </div>
        ))}

        {/* ── Settlement (Todo F: traditional paying system only) ── */}
        {settlement && (
          <div className={styles.section}>
            <h3 className={styles.sectionTitle}>Settlement</h3>

            {toWinner.length > 0 && (
              <table className={styles.table}>
                <tbody>
                  {toWinner.map((p, i) => (
                    <tr key={`w${i}`}>
                      <td className={styles.labelCell}>
                        {seatName(p.from)} pays {seatName(p.to)}
                        {p.doubled && <span className={styles.doubledTag}> East ×2</span>}
                      </td>
                      <td className={styles.numCell}>{p.amount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {betweenLosers.length > 0 && (
              <>
                <h4 className={styles.subTitle}>Between the losing hands</h4>
                <table className={styles.table}>
                  <tbody>
                    {betweenLosers.map((p, i) => (
                      <tr key={`l${i}`}>
                        <td className={styles.labelCell}>
                          {seatName(p.from)} pays {seatName(p.to)}
                          {p.doubled && <span className={styles.doubledTag}> East ×2</span>}
                        </td>
                        <td className={styles.numCell}>{p.amount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}

            {settlement.payments.length === 0 && (
              <p className={styles.drawNote}>Nothing changed hands this time.</p>
            )}

            <h4 className={styles.subTitle}>Net this hand</h4>
            <table className={styles.table}>
              <tbody>
                {settlement.deltas.map((d, seat) => (
                  <tr key={seat}>
                    <td className={styles.labelCell}>{seatName(seat)}</td>
                    <td className={`${styles.numCell} ${d < 0 ? styles.negative : styles.positive}`}>
                      {d > 0 ? `+${d}` : d}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* ── Running totals ── */}
        <div className={styles.section}>
          <h3 className={styles.sectionTitle}>Running totals{isDraw ? ' (unchanged)' : ''}</h3>
          <table className={styles.table}>
            <tbody>
              {runningTotals.map(({ name, total }) => (
                <tr key={name}>
                  <td className={styles.labelCell}>{name}</td>
                  <td className={styles.numCell}>{total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <button type="button" className={styles.newHandBtn} onClick={onNewHand}>
          New hand
        </button>
      </div>
    </div>
  );
}
