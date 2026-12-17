/**
 * Odds test driver.
 *   npx tsx src/ai/odds-run.ts <handsPerJob> <jobsPerConfig> <parallel> <report.md> [reportOnly]
 * Configs: commit within 3 or 4 tiles, knitting off or on (4 configs).
 * Each job is its own process; results land in sim-results/odds-parts/ and the
 * report is rewritten after every job. Local only.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { Cell } from './odds.js';

const handsPerJob = Number(process.argv[2] ?? 25000);
const jobsPer     = Number(process.argv[3] ?? 2);
const parallel    = Number(process.argv[4] ?? 8);
const outFile     = process.argv[5] ?? 'odds.md';
const reportOnly  = process.argv[6] === 'reportOnly';
const dir = 'sim-results/odds-parts';

interface Job { away: number; knit: boolean; idx: number; file: string; done: boolean }
const jobs: Job[] = [];
let n = 0;
for (const knit of [false, true]) for (const away of [3, 4]) for (let i = 0; i < jobsPer; i++) {
  jobs.push({ away, knit, idx: n, file: `${dir}/a${away}-k${knit ? 1 : 0}-${i}.json`, done: false });
  n++;
}

const P_GUESS = [1, 0.45, 0.2, 0.08, 0.03];
const stage = (tl: number): string => tl >= 16 ? 'early (16+ turns left)' : tl >= 10 ? 'middle (10-15)' : tl >= 5 ? 'late (5-9)' : 'final (0-4)';
const STAGES = ['early (16+ turns left)', 'middle (10-15)', 'late (5-9)', 'final (0-4)'];

function wilson(got: number, n: number): [number, number] {
  if (n === 0) return [0, 0];
  const z = 1.96, p = got / n, d = 1 + z * z / n;
  const c = p + z * z / (2 * n), m = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return [Math.max(0, (c - m) / d), Math.min(1, (c + m) / d)];
}
const pct = (x: number): string => (100 * x).toFixed(1) + '%';
function cellText(c: { n: number; got: number } | undefined): string {
  if (!c || c.n === 0) return '-';
  const [lo, hi] = wilson(c.got, c.n);
  const few = c.n < 30 ? ' (few)' : '';
  return `${pct(c.got / c.n)} [${pct(lo)}-${pct(hi)}] n=${c.n}${few}`;
}

function load(filter: (j: Job) => boolean): { tally: Map<string, Cell>; hands: number; files: number } {
  const tally = new Map<string, Cell>();
  let hands = 0, files = 0;
  for (const j of jobs) {
    if (!filter(j) || !readdirSync(dir).includes(j.file.split('/').pop()!)) continue;
    const d = JSON.parse(readFileSync(j.file, 'utf8')) as { hands: number; tally: [string, Cell][] };
    hands += d.hands; files += 1;
    for (const [k, c] of d.tally) {
      const t = tally.get(k) ?? { n: 0, got: 0, anySpecial: 0, won: 0 };
      t.n += c.n; t.got += c.got; t.anySpecial += c.anySpecial; t.won += c.won;
      tally.set(k, t);
    }
  }
  return { tally, hands, files };
}

/** Sum cells matching scope/mode, grouped by a key function. */
function group(tally: Map<string, Cell>, scope: string, mode: string, keyFn: (target: string, away: number, tl: number) => string | null): Map<string, { n: number; got: number }> {
  const out = new Map<string, { n: number; got: number }>();
  for (const [k, c] of tally) {
    const [sc, md, target, a, tl] = k.split('|');
    if (sc !== scope || md !== mode) continue;
    const key = keyFn(target!, Number(a), Number(tl));
    if (key === null) continue;
    const g = out.get(key) ?? { n: 0, got: 0 };
    g.n += c.n; g.got += c.got; out.set(key, g);
  }
  return out;
}

function report(): void {
  const L: string[] = [];
  L.push('# Odds test: how likely is a special hand to be completed?', '',
    `${new Date().toLocaleString()}. ${handsPerJob} hands per job, ${jobsPer} job(s) per setting. ` +
    'A hand "away = k" needs k more tiles. Each seat/target/distance is counted once per hand (the first time that distance is reached). ' +
    '"Completed" = that seat went on to win with exactly that special hand. Figures are the chance of completing, with a 95% range and the number of cases; "(few)" means under 30 cases.', '');
  for (const knit of [false, true]) for (const away of [3, 4]) {
    const { tally, hands, files } = load(j => j.knit === knit && j.away === away);
    if (!files) continue;
    L.push(`## Commit within ${away} tiles, knitting & crocheting ${knit ? 'ON' : 'OFF'} (${hands} hands, ${files} job(s))`, '');
    L.push('### A. Committed seats: chance of completing the target they stuck to (what the AI\'s odds table guesses)', '',
      '| tiles away | AI guess | all stages | ' + STAGES.join(' | ') + ' |', '|---|---|---|' + STAGES.map(() => '---').join('|') + '|');
    const byStage = group(tally, 'chosen', 'committed', (_t, a, tl) => `${a}|${stage(tl)}`);
    const byAway  = group(tally, 'chosen', 'committed', (_t, a) => `${a}`);
    for (let a = 0; a <= 4; a++) {
      L.push(`| ${a} | ${pct(P_GUESS[a]!)} | ${cellText(byAway.get(`${a}`))} | ` + STAGES.map(s => cellText(byStage.get(`${a}|${s}`))).join(' | ') + ' |');
    }
    L.push('', '### B. Committed seats, by target (all stages together)', '', '| target | ' + [0, 1, 2, 3, 4].map(a => `${a} away`).join(' | ') + ' |', '|---|---|---|---|---|---|');
    const byTarget = group(tally, 'chosen', 'committed', (t, a) => `${t}|${a}`);
    const targets = [...new Set([...byTarget.keys()].map(k => k.split('|')[0]!))].sort();
    for (const t of targets) L.push(`| ${t} | ` + [0, 1, 2, 3, 4].map(a => cellText(byTarget.get(`${t}|${a}`))).join(' | ') + ' |');
    L.push('', '### C. Ordinary play (shipped AI, not committed): chance of completing any special hand that is k away, by target', '',
      'This understates the odds for a determined player, because ordinary play throws away tiles for hands it is not chasing.', '',
      '| target | ' + [0, 1, 2, 3, 4, 5].map(a => `${a} away`).join(' | ') + ' |', '|---|---|---|---|---|---|---|');
    const norm = group(tally, 'scan', 'normal', (t, a) => `${t}|${a}`);
    const nt = [...new Set([...norm.keys()].map(k => k.split('|')[0]!))].sort();
    for (const t of nt) L.push(`| ${t} | ` + [0, 1, 2, 3, 4, 5].map(a => cellText(norm.get(`${t}|${a}`))).join(' | ') + ' |');
    L.push('');
  }
  mkdirSync('sim-results', { recursive: true });
  writeFileSync(`sim-results/${outFile}`, L.join('\n'));
}

function run(job: Job): Promise<void> {
  return new Promise(resolve => {
    const seed = 700001 + job.idx * 1_000_000;
    const p = spawn('npx', ['tsx', 'src/ai/odds-job.ts', String(handsPerJob), String(seed), job.knit ? '1' : '0', String(job.away), job.file], { stdio: 'inherit' });
    p.on('close', () => { job.done = true; report(); resolve(); });
  });
}

mkdirSync(dir, { recursive: true });
if (reportOnly) { report(); } else {
  const queue = [...jobs];
  await Promise.all(Array.from({ length: parallel }, async () => { for (let j = queue.shift(); j; j = queue.shift()) await run(j); }));
  console.log('ALL DONE');
}
