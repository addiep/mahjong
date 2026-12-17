/**
 * Module 4.8 -- overnight runner.
 *
 *   npx tsx src/ai/sim-overnight.ts [hands] [parallel]
 *
 * Runs every challenger of every experiment as its own process (so all cores
 * stay busy), plus the specials experiment again with knitting and crocheting
 * on. After each job finishes it rewrites sim-results/overnight.md, so a
 * partial report exists at any time. Local only.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { EXPERIMENTS } from './sim-cli.js';

const hands    = Number(process.argv[2] ?? 40000);
const parallel = Number(process.argv[3] ?? 9);
const only     = process.argv[4] ? process.argv[4].split(',') : null;
const outFile  = process.argv[5] ?? 'overnight.md';

interface Job { exp: string; label: string; knit: boolean; header?: string | undefined; row?: string | undefined; seconds?: number | undefined }

const jobs: Job[] = [];
for (const [exp, e] of Object.entries(EXPERIMENTS)) {
  if (only && !only.includes(exp)) continue;
  for (const c of e.challengers) jobs.push({ exp, label: c.label, knit: false });
}
for (const exp of Object.keys(EXPERIMENTS)) {
  if (only && !only.includes(exp)) continue;
  if (!(exp === 'specials' || exp === 'combined' || EXPERIMENTS[exp]!.both)) continue;
  for (const c of EXPERIMENTS[exp]!.challengers) jobs.push({ exp, label: c.label, knit: true });
}

mkdirSync('sim-results', { recursive: true });
const startedAt = Date.now();

function report(): void {
  const lines: string[] = [`# Overnight AI simulation: ${hands} hands per challenger`, '',
    `Started ${new Date(startedAt).toLocaleString()}; ${jobs.filter(j => j.row).length}/${jobs.length} jobs finished.`, '',
    'Score = points per seat per hand, challenger minus current AI, paired by deal (each deal played twice with seats swapped).',
    '"pool" is your own hand score; "traditional" is settled points. A difference only counts when the +/- range excludes zero.', ''];
  const groups = new Map<string, Job[]>();
  for (const j of jobs) { const k = `${j.exp}${j.knit ? ' (knitting on)' : ''}`; groups.set(k, [...(groups.get(k) ?? []), j]); }
  for (const [k, js] of groups) {
    lines.push(`## ${k}`, EXPERIMENTS[js[0]!.exp]!.question, '', '```');
    const hdr = js.find(j => j.header)?.header;
    if (hdr) lines.push(hdr);
    for (const j of js) lines.push(j.row ?? `${j.label}  ... not finished`);
    lines.push('```', '');
  }
  writeFileSync(`sim-results/${outFile}`, lines.join('\n'));
}

function run(job: Job): Promise<void> {
  return new Promise(resolve => {
    const t0 = Date.now();
    const args = ['tsx', 'src/ai/sim-cli.ts', 'run', job.exp, String(hands), `--only=${job.label}`];
    if (job.knit) args.push('--knit');
    const p = spawn('npx', args, { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    p.stdout.on('data', d => { out += String(d); });
    p.on('close', () => {
      const ls = out.split('\n').filter(l => l.trim());
      job.header = ls.find(l => l.startsWith('challenger'));
      job.row = ls.find(l => l.startsWith(job.label)) ?? `${job.label}  FAILED`;
      job.seconds = (Date.now() - t0) / 1000;
      report();
      console.log(`done ${job.exp}${job.knit ? '+knit' : ''}: ${job.label} (${Math.round(job.seconds)}s)`);
      resolve();
    });
  });
}

async function main(): Promise<void> {
  report();
  const queue = [...jobs];
  await Promise.all(Array.from({ length: parallel }, async () => {
    for (let j = queue.shift(); j; j = queue.shift()) await run(j);
  }));
  console.log('ALL DONE');
}
main();
