/**
 * Frequency job: all four seats the shipped AI; count which special hands win.
 *   npx tsx src/ai/freq-job.ts <hands> <seed> <knit 0|1> <out.json>
 */
import { writeFileSync } from 'node:fs';
import { DEFAULT_SCORING_CONFIG } from '../scoring-config.js';
{
  const c = DEFAULT_SCORING_CONFIG as { buriedTreasure: number; wrigglySnake: number; allPairsHonours: number; doubleLimit: number };
  if (process.env.SIM_BT)  c.buriedTreasure  = Number(process.env.SIM_BT);
  if (process.env.SIM_WS)  c.wrigglySnake    = Number(process.env.SIM_WS);
  if (process.env.SIM_APH) c.allPairsHonours = Number(process.env.SIM_APH);
  if (process.env.SIM_UW)  c.doubleLimit     = Number(process.env.SIM_UW);
}
import { buildWall } from '../wall.js';
import { createGameState, DEFAULT_CONFIG, GameConfig, GameState } from '../game-state.js';
import { GameRunner } from '../game-runner.js';
import { scoreWinningHand } from '../scoring.js';
import { HeuristicController } from './heuristic-controller.js';
import { makeTuning } from './tuning.js';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const [handsS, seedS, knitS, out, preset = 'shipped'] = process.argv.slice(2);
const PRESETS = {
  shipped: {},
  old:     { keep: { dragon: 11, ownWind: 11 }, chowMode: 'standard', commitMargin: 2, dangerScale: 4 },
  chowers: { keep: { dragon: 11, ownWind: 11 }, chowMode: 'always', commitMargin: 2, dangerScale: 4 },
} as const;
const hands = Number(handsS), seed = Number(seedS), knit = knitS === '1';
const config: GameConfig = { ...DEFAULT_CONFIG, knittingEnabled: knit, payingSystem: 'pool' };
const counts: Record<string, number> = {};
const scoreByName: Record<string, number> = {};
let wins = 0, draws = 0, scoreSum = 0;
let lastTotal = 0;
const bump = (k: string) => { counts[k] = (counts[k] ?? 0) + 1; scoreByName[k] = (scoreByName[k] ?? 0) + lastTotal; };

for (let k = 0; k < hands; k++) {
  const real = Math.random;
  Math.random = mulberry32(seed + k);
  let state: GameState;
  try { state = createGameState(config, buildWall(config.playerCount, config.deadWall ?? false), ['A', 'B', 'C', 'D']); }
  finally { Math.random = real; }
  const controllers = [0, 1, 2, 3].map(i => new HeuristicController(i as 0 | 1 | 2 | 3, makeTuning(PRESETS[preset as keyof typeof PRESETS] as Partial<import('./tuning.js').AiTuning>)));
  const final = await new GameRunner(state, controllers).run();
  const hr = final.handResult!;
  if (hr.reason !== 'win' || hr.winnerSeat === null || !hr.winningTile) { draws += 1; continue; }
  wins += 1;
  const p = final.players[hr.winnerSeat]!;
  const concealed = hr.selfDraw ? p.concealed : [...p.concealed, hr.winningTile];
  const r = scoreWinningHand({
    concealed, declaredMelds: p.melds, bonusTiles: p.bonusTiles, winningTile: hr.winningTile,
    winContext: { source: hr.winSource ?? 'self-draw-wall', isLastWallTile: hr.isLastWallTile ?? false },
    seatWind: p.seatWind, prevailingWind: final.prevailingWind, seat: p.seat, gameConfig: final.config,
    wonByDiscard: !hr.selfDraw, robbingKong: hr.robbedKong ?? false, openingHand: hr.openingHand ?? false,
    firstDiscard: hr.firstDiscard ?? false, lastDiscard: hr.lastDiscard ?? false,
  });
  scoreSum += r.total; lastTotal = r.total;
  if (r.specialHand) bump(r.specialHand);
  else if (r.doublingLines.some(d => d.label.includes('All Honours'))) bump('All Honours (x3)');
  else bump('(ordinary hand)');
}
writeFileSync(out!, JSON.stringify({ hands, wins, draws, scoreSum, counts, scoreByName }));
console.log(`freq job done: ${hands} hands`);
