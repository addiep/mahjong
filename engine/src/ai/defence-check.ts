/**
 * Defence check. Two measurements:
 *  1. How often does the defensive overlay change a discard? (shadow controller with dangerScale 0 sees the same states)
 *  2. Does a larger dangerScale cut how often a seat throws the winning tile? (feeds per hand, 4 scales)
 * npx tsx src/ai/defence-check.ts <hands for part 1> <hands for part 2 per scale>
 */
import { buildWall } from '../wall.js';
import { createGameState, DEFAULT_CONFIG, GameConfig, GameState, SeatIndex } from '../game-state.js';
import { GameRunner, PlayerController } from '../game-runner.js';
import { DiscardAction } from '../turn-engine.js';
import { ClaimDecision } from '../game-state.js';
import { HeuristicController } from './heuristic-controller.js';
import { defensivePenalty } from './discard.js';
import { inferTable } from '../inference.js';
import { makeTuning, withTuning } from './tuning.js';
import { simulate } from './simulate.js';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const stats = { decisions: 0, anyPenalty: 0, bigPenalty: 0, changed: 0, closeness: { none: 0, building: 0, near: 0, ready: 0 } as Record<string, number> };

class Probe implements PlayerController {
  private real: HeuristicController; private shadow: HeuristicController;
  private shipped = makeTuning(); private zero = makeTuning({ dangerScale: 0 });
  constructor(seat: SeatIndex) { this.real = new HeuristicController(seat, this.shipped); this.shadow = new HeuristicController(seat, this.zero); }
  async getDiscardAction(state: GameState, seat: SeatIndex): Promise<DiscardAction> {
    const a = await this.real.getDiscardAction(state, seat);
    const b = await this.shadow.getDiscardAction(state, seat);
    if (a.type === 'DISCARD' && b.type === 'DISCARD') {
      stats.decisions += 1;
      if (a.tileId !== b.tileId) stats.changed += 1;
      const table = inferTable(state);
      let max = 0;
      for (const t of state.players[seat]!.concealed) max = Math.max(max, withTuning(this.shipped, () => defensivePenalty(state, seat, t, table)));
      if (max > 0.01) stats.anyPenalty += 1;
      if (max >= 1) stats.bigPenalty += 1;
      for (const p of table.players) if (p.seat !== seat) stats.closeness[p.closeness.level] = (stats.closeness[p.closeness.level] ?? 0) + 1;
    }
    return a;
  }
  getClaimDecision(state: GameState, seat: SeatIndex): Promise<ClaimDecision> { return this.real.getClaimDecision(state, seat); }
}

const [h1, h2] = process.argv.slice(2).map(Number);
const config: GameConfig = { ...DEFAULT_CONFIG, payingSystem: 'pool' };
for (let k = 0; k < (h1 ?? 300); k++) {
  const real = Math.random; Math.random = mulberry32(31000 + k);
  let state: GameState;
  try { state = createGameState(config, buildWall(4, false), ['A', 'B', 'C', 'D']); } finally { Math.random = real; }
  await new GameRunner(state, [0, 1, 2, 3].map(i => new Probe(i as SeatIndex))).run();
}
const pc = (x: number) => (100 * x / Math.max(1, stats.decisions)).toFixed(2) + '%';
console.log(`Part 1 (${h1} hands, ${stats.decisions} discard decisions)`);
console.log(`  some tile in hand carried a defence penalty > 0: ${pc(stats.anyPenalty)}`);
console.log(`  penalty of 1 or more on some tile:               ${pc(stats.bigPenalty)}`);
console.log(`  defence changed the tile thrown:                 ${pc(stats.changed)}`);
const totC = Object.values(stats.closeness).reduce((a, b) => a + b, 0);
console.log(`  opponent closeness reads (per opponent per decision): ` + Object.entries(stats.closeness).map(([k, v]) => `${k} ${(100 * v / Math.max(1, totC)).toFixed(1)}%`).join(', '));

console.log(`\nPart 2 (${h2} hands per scale): times a seat threw the winning tile, per 100 hands`);
for (const s of [0, 2, 8, 32]) {
  const r = await simulate([{ label: `scale ${s}`, tuning: makeTuning({ dangerScale: s }) }, { label: 'shipped', tuning: makeTuning() }], { hands: h2 ?? 2000, seed: 4000 });
  const [a, b] = r.variants;
  console.log(`  dangerScale ${String(s).padEnd(3)} feeds/100 hands: ${(100 * a!.feeds / a!.seatHands).toFixed(2)} per seat (shipped seats at same table: ${(100 * b!.feeds / b!.seatHands).toFixed(2)})`);
}
