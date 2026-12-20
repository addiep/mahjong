/**
 * Module 4.8 -- command-line front end for the AI simulator.
 *
 *   npx tsx src/ai/sim-cli.ts baseline [hands]            # all four seats current AI; opening-hand table
 *   npx tsx src/ai/sim-cli.ts experiments                 # list experiments
 *   npx tsx src/ai/sim-cli.ts run <experiment> [hands]    # each challenger vs the current AI, paired
 *   npx tsx src/ai/sim-cli.ts run <experiment> [hands] --knit   # with knitting & crocheting allowed
 *
 * Runs locally and touches nothing else; nothing here is deployed.
 *
 * 'current' means DEFAULT_TUNING. It changed on 2026-12-16, so the experiment
 * labels and results from before then refer to the older defaults.
 */

import { simulate, compare, Variant } from './simulate.js';
import { makeTuning, AiTuning } from './tuning.js';

import { makeOddsLookup } from './odds-table.js';
let lookup: ReturnType<typeof makeOddsLookup> | null = null;
/** Measured special-hand odds, built on first use from sim-results/odds-parts. */
const measured = (name: string, away: number, turnsLeft: number): number | undefined => (lookup ??= makeOddsLookup())(name, away, turnsLeft);

const base: Variant = { label: 'current', tuning: makeTuning() };

const v = (label: string, o: Partial<AiTuning>): Variant => ({ label, tuning: makeTuning(o) });

/** Each experiment is a question; each challenger is played against the current AI. */
export const EXPERIMENTS: Record<string, { question: string; challengers: Variant[]; base?: Variant; both?: boolean }> = {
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

  // --- 2026-12-17: measured odds by hand, tiles away and turns left ---
  // --- 2026-12-17: fresh deals, other opponents, checked against the pre-2026-12-16 AI (all under the scores in force) ---
  'fresh-vs-old': {
    question: 'N1. Fresh deals (seed 500001+): the AI as now configured v the pre-2026-12-16 AI (chow, lone honours 11, margin 2, defence 4, guessed odds, no round-wind handling).',
    base: v('old settings', { keep: { dragon: 11, ownWind: 11 }, chowMode: 'standard', commitMargin: 2, dangerScale: 4, oddsLookup: undefined, roundWindLone: undefined, roundWindPair: undefined, roundWindClaim: false }),
    challengers: [v('current settings', {})],
    both: true,
  },
  'vs-chowers': {
    question: 'N2. Different opponents: the AI as now configured v players who always chow and hold lone dragons/winds (keep 11), as people at a table might.',
    base: v('chow-happy opponents', { keep: { dragon: 11, ownWind: 11 }, chowMode: 'always', commitMargin: 2, dangerScale: 4, oddsLookup: undefined, roundWindLone: undefined, roundWindPair: undefined, roundWindClaim: false }),
    challengers: [v('current settings', {})],
    both: true,
  },
  'measured-odds': {
    question: 'M1. Replace the guessed odds table with the measured one (by hand, tiles away, turns left). Margin = how much better than a normal hand a special must look.',
    challengers: [0.7, 1, 1.5, 2].map(m => v(`measured odds, margin ${m}`, { oddsLookup: measured, commitMargin: m })),
    both: true,
  },
  'wind-odds': {
    question: 'C1. Round-wind handling plus the measured odds table together, under the new scores (BT 500, WS 500, APH 1000, UW 1000), against the shipped AI.',
    challengers: [
      v('round wind (keep 7/14 + claim) + measured odds, margin 1', { roundWindLone: 7, roundWindPair: 14, roundWindClaim: true, oddsLookup: measured, commitMargin: 1 }),
      v('round wind (keep 7/14 + claim) + measured odds, margin 0.7', { roundWindLone: 7, roundWindPair: 14, roundWindClaim: true, oddsLookup: measured, commitMargin: 0.7 }),
      v('round wind only (keep 7/14 + claim)', { roundWindLone: 7, roundWindPair: 14, roundWindClaim: true }),
      v('measured odds only, margin 1', { oddsLookup: measured, commitMargin: 1 }),
    ],
    both: true,
  },
  'decisions': {
    question: 'D1. Wind of the round, kongs and the East seat, each against the shipped AI.',
    challengers: [
      v('round wind lone keep 7', { roundWindLone: 7 }),
      v('round wind lone keep 7 + pair 14', { roundWindLone: 7, roundWindPair: 14 }),
      v('round wind pung claimed', { roundWindClaim: true }),
      v('round wind keep 7/14 + claimed', { roundWindLone: 7, roundWindPair: 14, roundWindClaim: true }),
      v('claimed kongs: always kong', { kongClaim: 'always' }),
      v('claimed kongs: never (pung only)', { kongClaim: 'never' }),
      v('suited kong only while 18+ turns left', { kongLateTurns: 18 }),
      v('suited kong until 6 turns left', { kongLateTurns: 6 }),
      v('no concealed/added kongs', { kongDeclare: 'never' }),
      v('East defence scale 5', { eastDangerScale: 5 }),
      v('East defence scale 0.5', { eastDangerScale: 0.5 }),
    ],
      },
  'offence-ceiling': {
    question: 'O1. Offence ceiling: does knowing which tiles are still live help what I keep and what I collect? public = plain counting, model = counting plus opponent reads, oracle = real wall (cheating). Each challenger plays against the current AI.',
    challengers: [
      v('discard: public live count, w 0.4', { liveInfo: 'public', outsWeight: 0.4 }),
      v('discard: model live count, w 0.4', { liveInfo: 'model', outsWeight: 0.4 }),
      v('discard: ORACLE live count, w 0.4', { liveInfo: 'oracle', outsWeight: 0.4 }),
      v('discard: ORACLE live count, w 1', { liveInfo: 'oracle', outsWeight: 1 }),
      v('suit: public live count, w 0.3', { liveInfo: 'public', suitLiveWeight: 0.3 }),
      v('suit: model live count, w 0.3', { liveInfo: 'model', suitLiveWeight: 0.3 }),
      v('suit: ORACLE live count, w 0.3', { liveInfo: 'oracle', suitLiveWeight: 0.3 }),
      v('both: model, discard 0.4 + suit 0.3', { liveInfo: 'model', outsWeight: 0.4, suitLiveWeight: 0.3 }),
      v('both: ORACLE, discard 0.4 + suit 0.3', { liveInfo: 'oracle', outsWeight: 0.4, suitLiveWeight: 0.3 }),
    ],
  },
  'outs-weight': {
    question: 'O3. Tune the public live-out weight for discards (no suit term).',
    challengers: [
      v('public outs w 0.2', { liveInfo: 'public', outsWeight: 0.2 }),
      v('public outs w 0.4', { liveInfo: 'public', outsWeight: 0.4 }),
      v('public outs w 1', { liveInfo: 'public', outsWeight: 1 }),
      v('public outs w 2', { liveInfo: 'public', outsWeight: 2 }),
      v('public outs w 4', { liveInfo: 'public', outsWeight: 4 }),
      v('public outs w 8', { liveInfo: 'public', outsWeight: 8 }),
      v('public outs w 16', { liveInfo: 'public', outsWeight: 16 }),
      v('public outs w 50', { liveInfo: 'public', outsWeight: 50 }),
    ],
  },
  'expert': {
    question: 'E1. Expert AI holdings model, each use against the current AI (which now has live-out counting).',
    challengers: [
      v('holdings defence gain 1', { holdDefence: 1 }),
      v('holdings defence gain 2', { holdDefence: 2 }),
      v('holdings defence gain 4', { holdDefence: 4 }),
      v('pair dead weight 1', { pairDeadWeight: 1 }),
      v('pair dead weight 3', { pairDeadWeight: 3 }),
      v('defence 2 + pair 1', { holdDefence: 2, pairDeadWeight: 1 }),
    ],
  },
  'pair-eye': {
    question: 'P1. Eye-or-discard: a pair unlikely to become a pung counts only as the hand\'s pair or chow material, against the current AI.',
    challengers: [
      v('pair eye: dead if wall copies < 0.01 (public dead only)', { pairEyeBelow: 0.01 }),
      v('pair eye: dead if wall copies < 0.5', { pairEyeBelow: 0.5 }),
      v('pair eye: dead if wall copies < 1', { pairEyeBelow: 1 }),
      v('pair eye: dead if wall copies < 1.5', { pairEyeBelow: 1.5 }),
    ],
  },
  'new-suit': {
    question: 'T1. Defence: an opponent with 1-2 melds who just threw a new suit counts as at least this close to winning, against the current AI.',
    challengers: [
      v('new-suit closeness 0.3', { newSuitCloseness: 0.3 }),
      v('new-suit closeness 0.5', { newSuitCloseness: 0.5 }),
      v('new-suit closeness 0.7', { newSuitCloseness: 0.7 }),
      v('new-suit closeness 1', { newSuitCloseness: 1 }),
    ],
  },
  'pung-progress': {
    question: 'U1. Claim a pung only when it brings the hand closer to winning (structure measure), against the current AI (which always claims a pung that fits the plan).',
    challengers: [
      v('pung only if progress (suit tiles)', { pungNeedsProgress: 'suited' }),
      v('pung only if progress (all tiles)', { pungNeedsProgress: 'all' }),
    ],
  },
  'normal-ev': {
    question: 'T1. The value of the ordinary plan (normalPlanEv, now 40) that a special hand must beat. Sweep it, against the current AI.',
    challengers: [20, 80, 160, 320].map(n => v(`normalPlanEv ${n}`, { normalPlanEv: n })),
  },
  'normal-ev-suit': {
    question: 'T2. The value of the ordinary plan depends on the most tiles held in one suit (concealed + melded), from the dealt-hand table (about -40, 7, 158, 385, 1243 for 5..9), against the current AI. Floor 100.',
    challengers: [
      v('flat 100 (control)', { normalPlanEv: 100 }),
      ...[0.25, 0.33, 0.5, 1].map(k => v(`suit table x${k}, floor 100`, {
        normalPlanEv: 100,
        normalPlanBySuit: [0,0,0,0,0,0,7,158,385,1243,1243,1243,1243,1243,1243].map(x => x * k),
      })),
    ],
  },
  'knit-crowd': {
    question: 'K1. A knitting read counts as an opponent collecting both suits it keeps (so I lean to the third suit). Run with --knit, against the current AI.',
    challengers: [
      v('knit crowding', { knitCrowding: true }),
      v('knit crowding + crowdPenalty 2', { knitCrowding: true, crowdPenalty: 2 }),
    ],
  },
  'recheck': {
    question: 'R1. Re-check older settings against the AI with normalPlanEv 100 (they were tuned at 40): lone dragon and own wind keep-values (now 7), going dirty (turn 5), defence scale (2).',
    challengers: [
      v('lone dragon keep 5.5', { keep: { dragon: 5.5 } }),
      v('lone dragon keep 9', { keep: { dragon: 9 } }),
      v('lone own wind keep 5.5', { keep: { ownWind: 5.5 } }),
      v('lone own wind keep 9', { keep: { ownWind: 9 } }),
      v('go dirty at turn 3', { dirtySwitchTurn: 3 }),
      v('go dirty at turn 8', { dirtySwitchTurn: 8 }),
      v('defence scale 0', { dangerScale: 0 }),
      v('defence scale 8', { dangerScale: 8 }),
    ],
  },
  'chow-live': {
    question: 'C1. Chow only when the shape it uses is hard to finish by drawing (few live tiles would complete it), against the current AI (which never chows).',
    challengers: [
      v('chow if live outs <= 0', { chowLiveMax: 0 }),
      v('chow if live outs <= 1', { chowLiveMax: 1 }),
      v('chow if live outs <= 2', { chowLiveMax: 2 }),
      v('chow if live outs <= 3', { chowLiveMax: 3 }),
      v('chow if live outs <= 5', { chowLiveMax: 5 }),
    ],
  },
  'chow-draw': {
    question: 'C2. Chow only when the chance of drawing a finishing tile before the wall runs out is low, against the current AI (which never chows).',
    challengers: [
      v('chow if draw chance <= 10%', { chowDrawMax: 0.1 }),
      v('chow if draw chance <= 25%', { chowDrawMax: 0.25 }),
      v('chow if draw chance <= 40%', { chowDrawMax: 0.4 }),
      v('chow if draw chance <= 60%', { chowDrawMax: 0.6 }),
      v('chow if draw chance <= 80%', { chowDrawMax: 0.8 }),
    ],
  },
  'reads-fix': {
    question: 'R1. Opponent reads: stop the clean-hand bonus once the opponent keeps discarding the suit they melded, against the current AI.',
    challengers: [
      v('clean bonus only if <=1 discards of the suit', { cleanMaxDiscards: 1 }),
      v('clean bonus only if <=2 discards of the suit', { cleanMaxDiscards: 2 }),
      v('clean bonus only if <=3 discards of the suit', { cleanMaxDiscards: 3 }),
    ],
  },
  'offence-vs-public': {
    question: 'O2. Value of the knowledge itself: each estimate played head-to-head against plain counting (public), same weights.',
    base: v('public, discard 0.4 + suit 0.3', { liveInfo: 'public', outsWeight: 0.4, suitLiveWeight: 0.3 }),
    challengers: [
      v('model v public (both)', { liveInfo: 'model', outsWeight: 0.4, suitLiveWeight: 0.3 }),
      v('ORACLE v public (both)', { liveInfo: 'oracle', outsWeight: 0.4, suitLiveWeight: 0.3 }),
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
    const r = await simulate([ch, ex.base ?? base], { hands: hands2, knittingEnabled: knit, seed: Number(process.env.SIM_SEED ?? 1) });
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
