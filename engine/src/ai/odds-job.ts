/** One odds job: npx tsx src/ai/odds-job.ts <hands> <seed> <knit 0|1> <commitAway> <outfile.json> */
import { writeFileSync } from 'node:fs';
import { runOdds } from './odds.js';

const [hands, seed, knit, away, out] = process.argv.slice(2);
const r = await runOdds({ hands: Number(hands), seed: Number(seed), knit: knit === '1', commitAway: Number(away) });
writeFileSync(out!, JSON.stringify({
  hands: r.hands, wins: r.wins, tally: [...r.tally.entries()], names: [...r.unmatched.entries()],
}));
console.log(`odds job done: ${hands} hands, ${r.tally.size} cells`);
