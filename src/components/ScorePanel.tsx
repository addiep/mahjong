/**
 * Module 2.5 — Score Panel
 *
 * Shown at HAND_OVER. For a win: displays the winner's full hand (tiles +
 * declared melds + bonus tiles), the hand score breakdown, non-winners'
 * hand scores (exposed melds + concealed pungs), each player's bonus-tile
 * points, and running totals. For a draw: shows "Draw" with no score
 * breakdown and unchanged totals.
 *
 * Playtesting round 3 (2026-06-18):
 *  - winnerHand prop: winner's tiles rendered at the top of the overlay.
 *
 * Scoring fixes (2026-06-19):
 *  - Section renamed from 'Exposed melds' to 'Other players\' hands'.
 *
 * Todo F (2026-07-09):
 *  - `settlement` prop: under the traditional paying system, a "Settlement"
 *    section lists every payment (who pays whom, and where East's doubling
 *    applied) followed by each seat's net change. Absent under the default
 *    'pool' system and on a draw, where the panel renders exactly as before.
 */
import type {
  ScoreResult,
  BonusScoreResult,
  SeatIndex,
  ExposedMeldScoreResult,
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

export interface PlayerBonusInfo {
  name: string;
  seat: SeatIndex;
  bonus: BonusScoreResult;
  /** Full hand score for non-winners (melds + concealed pungs); null for the winner. */
  meldScore: ExposedMeldScoreResult | null;
}

export interface ScorePanelProps {
  winnerName: string | null;
  result: ScoreResult | null;
  playerBonuses: PlayerBonusInfo[];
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

// ─── Winning hand layout ──────────────────────────────────────────────────────

interface DisplayGroup {
  readonly tiles: readonly TileData[];
  /** Tile shown face down to mark a concealed pung or kong. */
  readonly faceDownId: TileId | null;
}

/**
 * The winner's tiles split into the sets that were scored. Hands with no sets
 * (seven pairs and the like) fall back to melds plus the rest in sorted order.
 */
function winnerGroups(hand: WinnerHandInfo, result: ScoreResult | null): DisplayGroup[] {
  if (result && result.groups.length > 0) {
    return result.groups.map(g => {
      const tiles = [...g.tiles].sort(compareTiles);
      const markConcealed = g.concealed && (g.kind === 'pung' || g.kind === 'kong');
      // Never hide the winning tile: it stays visible with its gold border.
      const hidden = markConcealed ? tiles.find(t => t.id !== hand.winningTileId) : undefined;
      return { tiles, faceDownId: hidden?.id ?? null };
    });
  }
  const melds = hand.melds.map(m => ({
    tiles: m.tiles,
    faceDownId: m.type === 'concealed_kong' ? m.tiles[0]?.id ?? null : null,
  }));
  return hand.concealed.length > 0
    ? [...melds, { tiles: [...hand.concealed].sort(compareTiles), faceDownId: null }]
    : melds;
}

// ─── Component ────────────────────────────────────────────────────────────────

const TILE_SIZE = 40;

export function ScorePanel({
  winnerName,
  result,
  playerBonuses,
  runningTotals,
  winnerHand,
  settlement,
  onNewHand,
}: ScorePanelProps) {
  const isDraw = winnerName === null && result === null;

  const nonWinnersWithScore = playerBonuses.filter(
    pb => pb.meldScore !== null && pb.meldScore.total > 0,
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

        {/* ── Winner's hand display ── */}
        {winnerHand && (
          <div className={styles.winnerHandSection}>
            <div className={styles.winnerHandTiles}>
              {winnerGroups(winnerHand, result).map((group, i) => (
                <div key={i} className={styles.winnerMeld}>
                  {group.tiles.map((tile) => (
                    <TileView
                      key={tile.id}
                      tile={tile}
                      size={TILE_SIZE}
                      faceDown={tile.id === group.faceDownId}
                      highlight={tile.id === winnerHand.winningTileId ? 'gold' : undefined}
                    />
                  ))}
                </div>
              ))}
              {/* Bonus tiles */}
              {winnerHand.bonusTiles.length > 0 && (
                <div className={`${styles.winnerMeld} ${styles.winnerBonus}`}>
                  {winnerHand.bonusTiles.map((tile) => (
                    <TileView key={tile.id} tile={tile} size={TILE_SIZE - 4} />
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── Winning hand score breakdown ── */}
        {result && (
          <div className={styles.handScore}>
            {result.specialHand && (
              <div className={styles.specialHand}>{result.specialHand}</div>
            )}

            {result.lines.length > 0 && (
              <table className={styles.table}>
                <tbody>
                  {result.lines.map((l, i) => (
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

        {/* ── Non-winner hand scores ── */}
        {nonWinnersWithScore.length > 0 && (
          <div className={styles.section}>
            <h3 className={styles.sectionTitle}>Other players' hands</h3>
            <table className={styles.table}>
              <tbody>
                {nonWinnersWithScore.map(pb => (
                  <tr key={pb.seat}>
                    <td className={styles.labelCell}>{pb.name}</td>
                    <td className={styles.numCell}>{pb.meldScore!.total} pts</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* ── Bonus tiles ── */}
        {playerBonuses.some(pb => pb.bonus.count > 0) && (
          <div className={styles.section}>
            <h3 className={styles.sectionTitle}>Bonus tiles</h3>
            <table className={styles.table}>
              <tbody>
                {playerBonuses.map(pb =>
                  pb.bonus.count > 0 ? (
                    <tr key={pb.seat}>
                      <td className={styles.labelCell}>{pb.name}</td>
                      <td className={styles.numCell}>
                        {pb.bonus.points} pts
                        {pb.bonus.flowerCount > 0 && pb.bonus.seasonCount > 0
                          ? ` (${pb.bonus.flowerCount}f + ${pb.bonus.seasonCount}s)`
                          : pb.bonus.flowerCount > 0
                          ? ` (${pb.bonus.flowerCount} flower${pb.bonus.flowerCount > 1 ? 's' : ''})`
                          : ` (${pb.bonus.seasonCount} season${pb.bonus.seasonCount > 1 ? 's' : ''})`}
                      </td>
                    </tr>
                  ) : null
                )}
              </tbody>
            </table>
          </div>
        )}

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
