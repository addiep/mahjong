/**
 * Measured special-hand odds lookup (pure data, safe to bundle).
 * Cells come from odds-data.ts, which odds-table.ts generates from the odds test.
 * Hands whose win cannot be told from the hand name (All Honours is a x3
 * doubling, not a named hand) return undefined and use the guessed table.
 */
import { ODDS_DATA } from './odds-data.js';

const NO_MEASURE = new Set(['All Honours']);

export function stageIndex(turnsLeft: number): number {
  return turnsLeft >= 16 ? 0 : turnsLeft >= 10 ? 1 : turnsLeft >= 5 ? 2 : 3;
}

export interface OddsTableData { cells: Record<string, number>; pooled: Record<string, number> }

export function makeOddsLookup(data: OddsTableData = ODDS_DATA): (name: string, away: number, turnsLeft: number) => number | undefined {
  return (name, away, turnsLeft) => {
    if (NO_MEASURE.has(name)) return undefined;
    if (away === 0) return 1;
    const st = stageIndex(turnsLeft);
    return data.cells[`${name}|${away}|${st}`] ?? data.pooled[`${away}|${st}`];
  };
}
