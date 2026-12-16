/**
 * Module 4.8 -- command-line front end for the AI simulator.
 *
 *   npx tsx src/ai/sim-cli.ts baseline [hands]            # all four seats current AI; opening-hand table
 *   npx tsx src/ai/sim-cli.ts experiments                 # list experiments
 *   npx tsx src/ai/sim-cli.ts run <experiment> [hands]    # each challenger vs the current AI, paired
 *   npx tsx src/ai/sim-cli.ts run <experiment> [hands] --knit   # with knitting & crocheting allowed
 *
 * Runs locally and touches nothing else; nothing here is deployed.
 */

import { simulate, compare, Variant } from './simulate.js';
import { makeTuning, AiTuning } from './tuning.js';

const base: Variant = { label: 'current', tuning: makeTuning() };

const v = (label: string, o: Partial<AiTuning>): Variant => ({ label, tuning: makeTuning(o) });

/** Each experiment is a question; each challenger is played against the current AI. */
export const EXPERIMENTS: Record<string, { question: string; challengers: Variant[] }> = {
  'deal-suit': {
    question: 'Q1. How many tiles of one suit in the deal justify going for a clean hand? (otherwise go dirty at once)',
    challengers: [4, 5, 6, 7, 8].map(n => v(`clean only if >=${n} in suit`, { cleanMinSuitTiles: n })),
  },
  'honours': {
    question: 'Q2. How soon should dragons and winds go?',
    challengers: [
      v('guest winds shed first', { keep: { guestWindClean: 0.5, guestWindCleanPair: 3.5 } }),
      v('guest winds held longer', { keep: { guestWindClean: 9.5, guestWindCleanPair: 11 } }),
      v('lone dragons/own wind shed early', { keep: { dragon: 5.5, ownWind: 5.5 } }),
      v('lone dragons/own wind held long', { keep: { dragon: 13, ownWind: 13 } }),
      v('all lone honours shed first', { keep: { dragon: 0.5, ownWind: 0.5, guestWindClean: 0.5 } }),
    ],
  },
  'crowded-suit': {
    question: 'Q3. When opponents are collecting my suit, how soon should I switch?',
    challengers: [1, 2, 4, 8].map(n => v(`crowd penalty ${n}`, { crowdPenalty: n })),
  },
  'chows': {
    question: 'Q4. Should I take chows?',
    challengers: [
      v('never chow', { chowMode: 'never' }),
      v('always chow', { chowMode: 'always' }),
    ],
  },
  'defence': {
    question: 'Q5. How much should I worry about an opponent who looks nearly ready?',
    challengers: [0, 2, 8, 16].map(n => v(`defence scale ${n}`, { dangerScale: n })),
  },
  'dirty-turn': {
    question: 'Q6a. When should a messy hand give up on going clean?',
    challengers: [2, 3, 8, 12].map(n => v(`go dirty at turn ${n}`, { dirtySwitchTurn: n })),
  },
  // --- Follow-ups after the first overnight run (dragons and winds) ---
  'dragon-lone': {
    question: 'F1. Keep-value of a LONE dragon (own wind and dragon pairs left alone). Current = 11; first run used 5.5 for dragons and own wind together.',
    challengers: [3, 5.5, 7, 9, 10.5].map(n => v(`lone dragon keep ${n}`, { keep: { dragon: n } })),
  },
  'wind-lone': {
    question: 'F2. Keep-value of a LONE own wind (dragons left alone). Current = 11.',
    challengers: [3, 5.5, 7, 9, 10.5].map(n => v(`lone own wind keep ${n}`, { keep: { ownWind: n } })),
  },
  'dragon-pair': {
    question: 'F3. Keep-value of a dragon PAIR (2 points, and blocks others from punging). Current = 14; honour triplet = 15.',
    challengers: [9, 12, 14.5].map(n => v(`dragon pair keep ${n}`, { keep: { dragonPair: n } })),
  },
  'dragon-seen': {
    question: 'F4. Shed a lone dragon early (keep 5.5) but hold it once copies are already out: bonus per visible copy.',
    challengers: [2, 4, 6].map(n => v(`lone dragon 5.5 + ${n} per seen copy`, { keep: { dragon: 5.5 }, dragonSeenBonus: n })),
  },
  'combined': {
    question: 'C1. Do the winning settings still win when put together?',
    challengers: [
      v('all four changes', { keep: { dragon: 7 }, chowMode: 'never', commitMargin: 1, dangerScale: 2 }),
      v('all but the chow rule', { keep: { dragon: 7 }, commitMargin: 1, dangerScale: 2 }),
      v('dragon 5.5 + own wind 5.5', { keep: { dragon: 5.5, ownWind: 5.5 } }),
      v('dragon 7 + own wind 7', { keep: { dragon: 7, ownWind: 7 } }),
      v('margin 0.5 (more eager)', { commitMargin: 0.5 }),
    ],
  },
  'final': {
    question: 'C2. Both honours at 7 combined with the other winning changes.',
    challengers: [
      v('honours7 nochow m1 d2', { keep: { dragon: 7, ownWind: 7 }, chowMode: 'never', commitMargin: 1, dangerScale: 2 }),
      v('honours7 nochow m0.5 d2', { keep: { dragon: 7, ownWind: 7 }, chowMode: 'never', commitMargin: 0.5, dangerScale: 2 }),
      v('honours7 chows m0.5 d2', { keep: { dragon: 7, ownWind: 7 }, commitMargin: 0.5, dangerScale: 2 }),
      v('honours7 nochow only', { keep: { dragon: 7, ownWind: 7 }, chowMode: 'never' }),
    ],
  },
  'specials': {
    question: 'Q6b. How eager should I be for special hands (incl. knitting/crocheting with --knit)?',
    challengers: [
      v('specials off', { commitMargin: Infinity }),
      v('margin 1 (eager)', { commitMargin: 1 }),
      v('margin 1.5', { commitMargin: 1.5 }),
      v('margin 4 (cautious)', { commitMargin: 4 }),
    ],
  },
};

function pct(x: number): string { return (100 * x).toFixed(1) + '%'; }
function pad(s: string, n: number): string { return s.length >= n ? s : s + ' '.repeat(n - s.length); }

async function runBaseline(hands: number, knit: boolean): Promise<void> {
  const t0 = Date.now();
  const r = await simulate([base], { hands, knittingEnabled: knit });
  const st = r.variants[0]!;
  console.log(`Baseline: ${hands} hands, all four seats the current AI (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  console.log(`  draws ${pct(r.draws / hands)}   avg discards/hand ${r.avgTurns.toFixed(1)}`);
  console.log(`  win rate per seat ${pct(st.wins / st.seatHands)}   self-drawn share of wins ${pct(st.selfDrawWins / Math.max(1, st.wins))}`);
  console.log(`  mean winning score ${(st.winScoreSum / Math.max(1, st.wins)).toFixed(1)}   feeds per hand ${(st.feeds / hands).toFixed(2)}`);
  console.log('\nBy most tiles of one suit in the dealt hand:');
  console.log('  suit tiles | seat-hands | win rate | mean net');
  for (const k of [...st.byOpening.keys()].sort((a, b) => a - b)) {
    const b = st.byOpening.get(k)!;
    if (b.n < 20) continue;
    console.log(`  ${pad(String(k), 10)} | ${pad(String(b.n), 10)} | ${pad(pct(b.wins / b.n), 8)} | ${(b.net / b.n).toFixed(2)}`);
  }
}

async function runExperiment(name: string, hands: number, knit: boolean, only?: string): Promise<void> {
  const ex = EXPERIMENTS[name];
  if (!ex) { console.log(`Unknown experiment "${name}". Try: ${Object.keys(EXPERIMENTS).join(', ')}`); return; }
  const hands2 = hands - (hands % 2);
  console.log(`${ex.question}\n${hands2} hands (${hands2 / 2} deals, each played twice with seats swapped) per challenger${knit ? ', knitting & crocheting on' : ''}.`);
  console.log('Score = points per seat per hand. "pool" = your own hand score; "traditional" = settled points (East doubles).\n');
  console.log(`${pad('challenger', 36)} ${pad('pool score  chall v current', 28)} ${pad('pool diff (95% CI)', 20)} ${pad('traditional diff (95% CI)', 26)} verdict`);
  const sign = (x: number, d = 1): string => (x >= 0 ? '+' : '') + x.toFixed(d);
  for (const ch of ex.challengers) {
    if (only && ch.label !== only) continue;
    const r = await simulate([ch, base], { hands: hands2, knittingEnabled: knit });
    const c = compare(r, 0, 1);
    const verdict = c.pool.significant ? (c.pool.diff > 0 ? 'BETTER' : 'WORSE') : 'unclear';
    console.log(
      `${pad(ch.label, 36)} ${pad(c.pool.meanA.toFixed(1) + ' v ' + c.pool.meanB.toFixed(1), 28)} ` +
      `${pad(sign(c.pool.diff) + ' ± ' + c.pool.ci.toFixed(1), 20)} ` +
      `${pad(sign(c.trad.diff) + ' ± ' + c.trad.ci.toFixed(1), 26)} ${verdict}` +
      `   (win ${pct(c.winRateA)} v ${pct(c.winRateB)})`,
    );
  }
}

async function main(): Promise<void> {
  const [cmd, a, b] = process.argv.slice(2).filter(x => x !== '--knit' && !x.startsWith('--only='));
  const knit = process.argv.includes('--knit');
  if (cmd === 'baseline') return runBaseline(Number(a ?? 2000), knit);
  if (cmd === 'run') return runExperiment(a ?? '', Number(b ?? 2000), knit, process.argv.find(x => x.startsWith('--only='))?.slice(7));
  console.log('Experiments:');
  for (const [k, e] of Object.entries(EXPERIMENTS)) console.log(`  ${pad(k, 14)} ${e.question}`);
  console.log('\nUsage: sim-cli.ts baseline [hands] | run <experiment> [hands] [--knit]');
}

if (process.argv[1]?.endsWith('sim-cli.ts')) main().catch(err => { console.error(err); process.exit(1); });
