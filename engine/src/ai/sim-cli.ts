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
const EXPERIMENTS: Record<string, { question: string; challengers: Variant[] }> = {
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

async function runExperiment(name: string, hands: number, knit: boolean): Promise<void> {
  const ex = EXPERIMENTS[name];
  if (!ex) { console.log(`Unknown experiment "${name}". Try: ${Object.keys(EXPERIMENTS).join(', ')}`); return; }
  console.log(`${ex.question}\n${hands} paired hands per challenger${knit ? ', knitting & crocheting on' : ''}.\n`);
  console.log(`${pad('challenger', 36)} ${pad('win% (chall v current)', 24)} ${pad('win diff (95% CI)', 20)} ${pad('net/hand diff (95% CI)', 24)} verdict`);
  for (const ch of ex.challengers) {
    const r = await simulate([ch, base], { hands, knittingEnabled: knit });
    const c = compare(r, 0, 1);
    const wd = c.winRateDiff * 100, wci = c.winRateDiffCI * 100;
    const winSig = Math.abs(wd) > wci;
    const verdict =
      (winSig ? (wd > 0 ? 'wins MORE' : 'wins LESS') : 'wins same') + ', ' +
      (c.significant ? (c.netDiff > 0 ? 'scores MORE' : 'scores LESS') : 'score unclear');
    console.log(
      `${pad(ch.label, 36)} ${pad(pct(c.winRateA) + ' v ' + pct(c.winRateB), 24)} ` +
      `${pad((wd >= 0 ? '+' : '') + wd.toFixed(1) + ' ± ' + wci.toFixed(1) + ' pts', 20)} ` +
      `${pad((c.netDiff >= 0 ? '+' : '') + c.netDiff.toFixed(0) + ' ± ' + c.netDiffCI.toFixed(0), 24)} ${verdict}`,
    );
  }
}

async function main(): Promise<void> {
  const [cmd, a, b] = process.argv.slice(2).filter(x => x !== '--knit');
  const knit = process.argv.includes('--knit');
  if (cmd === 'baseline') return runBaseline(Number(a ?? 2000), knit);
  if (cmd === 'run') return runExperiment(a ?? '', Number(b ?? 2000), knit);
  console.log('Experiments:');
  for (const [k, e] of Object.entries(EXPERIMENTS)) console.log(`  ${pad(k, 14)} ${e.question}`);
  console.log('\nUsage: sim-cli.ts baseline [hands] | run <experiment> [hands] [--knit]');
}

main().catch(err => { console.error(err); process.exit(1); });
