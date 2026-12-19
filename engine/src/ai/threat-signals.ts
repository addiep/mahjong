/**
 * Threat-signal check (2026-12-19). Which public signals say an opponent is close to winning?
 *
 * At every discard decision, each opponent is snapshotted. Public signals are computed from the
 * discard log, melds and tile counts only. The outcome is read from the hidden hand: is the
 * opponent READY now (one tile from a standard win), and did they go on to WIN the hand.
 * Reported per stage: how often each signal fires, P(ready) and P(win) when it does, and the lift
 * over that stage's base rate. The existing closeness read (near / ready) is included for comparison.
 *
 * Standard hands only (knitting off, special hands ignored).
 *
 * npx tsx src/ai/threat-signals.ts <hands> [seed]
 */
import { buildWall } from '../wall.js';
import { createGameState, DEFAULT_CONFIG, GameConfig, GameState, SeatIndex, ClaimDecision } from '../game-state.js';
import { GameRunner, PlayerController } from '../game-runner.js';
import { DiscardAction } from '../turn-engine.js';
import { HeuristicController } from './heuristic-controller.js';
import { inferTable } from '../inference.js';
import { makeTuning } from './tuning.js';
import { countVector, standardUsable } from './shanten.js';
import { isSuited, isHonour, type Tile } from '../tiles.js';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

type Stage = 'early' | 'mid' | 'late';
const stageOf = (live: number): Stage => (live >= 60 ? 'early' : live >= 30 ? 'mid' : 'late');
const STAGES: Stage[] = ['early', 'mid', 'late'];

interface Snap { opp: number; stage: Stage; ready: boolean; sig: string[] }
let snaps: Snap[] = [];
const prevMelds = new Map<string, number>();     // `${hand}:${opp}` -> melds seen at the last snapshot
const lastMeldAt = new Map<string, number>();    // opp -> discard count when the last new meld was seen

interface Cnt { n: number; ready: number; win: number }
const tally = new Map<string, Cnt>();
const add = (key: string, ready: boolean, win: boolean) => {
  const c = tally.get(key) ?? { n: 0, ready: 0, win: 0 };
  c.n += 1; if (ready) c.ready += 1; if (win) c.win += 1; tally.set(key, c);
};

const isReady = (concealed: readonly Tile[], melds: number): boolean => {
  const sets = 4 - melds;
  const u = standardUsable(countVector(concealed), { setsNeeded: sets, allowChow: true, needPair: true });
  return u >= 3 * sets + 2 - 1;
};

let handNo = 0;

class Probe implements PlayerController {
  private real: HeuristicController;
  constructor(private seat: SeatIndex) { this.real = new HeuristicController(seat, makeTuning()); }
  async getDiscardAction(state: GameState, seat: SeatIndex): Promise<DiscardAction> {
    this.observe(state, seat);
    return this.real.getDiscardAction(state, seat);
  }
  getClaimDecision(state: GameState, seat: SeatIndex): Promise<ClaimDecision> { return this.real.getClaimDecision(state, seat); }

  private observe(state: GameState, seat: SeatIndex): void {
    const table = inferTable(state);
    const stage = stageOf(state.wall.live.length);
    const log = state.discardLog ?? [];
    for (const o of state.players) {
      if (o.seat === seat) continue;
      const mine = log.filter(e => e.seat === o.seat);
      const nd = mine.length;
      const mk = `${handNo}:${o.seat}`;
      const prev = prevMelds.get(mk) ?? 0;
      if (o.melds.length > prev) lastMeldAt.set(mk, nd);
      prevMelds.set(mk, o.melds.length);
      const sinceMeld = lastMeldAt.has(mk) ? nd - lastMeldAt.get(mk)! : 99;

      const sig: string[] = [];
      // ── tempo: tiles drawn and thrown straight back ──
      let streak = 0;
      for (let i = mine.length - 1; i >= 0 && mine[i]!.justDrawn; i--) streak += 1;
      if (streak >= 1) sig.push('drew-and-threw last (1+)');
      if (streak >= 2) sig.push('drew-and-threw last 2+');
      if (streak >= 3) sig.push('drew-and-threw last 3+');
      const last4 = mine.slice(-4);
      if (last4.length === 4 && last4.filter(e => e.justDrawn).length >= 3) sig.push('3 of last 4 drawn-and-thrown');

      // ── what they throw ──
      const last3 = mine.slice(-3);
      const mid = (e: { tile: Tile }) => isSuited(e.tile) && e.tile.value >= 4 && e.tile.value <= 6;
      const inner = (e: { tile: Tile }) => isSuited(e.tile) && e.tile.value >= 3 && e.tile.value <= 7;
      if (stage !== 'early' && last3.some(mid)) sig.push('middle tile (4-6) in last 3 discards');
      if (stage !== 'early' && mine.slice(-1).some(mid)) sig.push('middle tile (4-6) as the last discard');
      if (stage !== 'early' && last3.length === 3 && last3.every(inner)) sig.push('last 3 discards all 3-7');
      if (stage !== 'early' && mine.slice(-2).some(e => isHonour(e.tile))) sig.push('honour in last 2 discards');
      if (last3.length === 3 && last3.every(e => isSuited(e.tile) && e.tile.suit === (last3[0]!.tile as { suit?: string }).suit)) sig.push('last 3 discards one suit');
      // a suit they had never thrown (6+ discards before) thrown now
      if (nd >= 7) {
        const before = mine.slice(0, -2), recent = mine.slice(-2);
        const thrownBefore = new Set(before.filter(e => isSuited(e.tile)).map(e => (e.tile as { suit: string }).suit));
        if (recent.some(e => isSuited(e.tile) && !thrownBefore.has((e.tile as { suit: string }).suit))) sig.push('first discard of a new suit (after 5+ others)');
      }
      // honours-only so far, then a suit, or suits only then honours
      if (nd >= 6 && mine.slice(0, -1).every(e => isSuited(e.tile)) && isHonour(mine[nd - 1]!.tile)) sig.push('first honour after only suits (6+)');

      // ── melds ──
      sig.push(`melds ${Math.min(o.melds.length, 3)}${o.melds.length >= 3 ? '+' : ''}`);
      if (o.melds.length >= 1 && sinceMeld <= 2) sig.push('melded within last 2 discards');
      if (o.melds.length >= 1 && sinceMeld >= 5) sig.push('has melds, none for 5+ discards');
      if (o.melds.length === 0 && stage === 'late') sig.push('no melds, late');
      if (o.melds.length >= 1 && o.melds.some(m => m.tiles[0] && isHonour(m.tiles[0]))) sig.push('exposed honour meld');
      if (o.melds.length >= 2 && streak >= 1) sig.push('2+ melds and drew-and-threw');

      // ── combined / the existing read ──
      const lvl = table.players.find(p => p.seat === o.seat)!.closeness.level;
      sig.push(`existing read: ${lvl}`);

      {
        const m = Math.min(o.melds.length, 3);
        const ns = sig.includes('first discard of a new suit (after 5+ others)');
        sig.push(`STRAT melds ${m}${m === 3 ? '+' : ''}: ${ns ? 'new-suit discard' : 'no new-suit discard'}`);
      }
      snaps.push({ opp: o.seat, stage, ready: isReady(o.concealed, o.melds.length), sig });
    }
  }
}

const [hands = 500, seed0 = 61000] = process.argv.slice(2).map(Number);
const config: GameConfig = { ...DEFAULT_CONFIG, payingSystem: 'pool', knittingEnabled: false };
const t0 = Date.now();
let draws = 0;
for (let k = 0; k < hands; k++) {
  snaps = []; handNo = k;
  const real = Math.random; Math.random = mulberry32(seed0 + k);
  let state: GameState;
  try { state = createGameState(config, buildWall(4, false), ['A', 'B', 'C', 'D']); } finally { Math.random = real; }
  const final = await new GameRunner(state, [0, 1, 2, 3].map(i => new Probe(i as SeatIndex))).run();
  const hr = final.handResult!;
  const winner = hr.reason === 'win' ? hr.winnerSeat : null;
  if (winner === null) draws += 1;
  for (const s of snaps) {
    const win = winner === s.opp;
    add(`BASE|${s.stage}`, s.ready, win);
    for (const g of s.sig) add(`${g}|${s.stage}`, s.ready, win);
    // anything the existing read misses
    const anyNew = s.sig.some(g => /^(drew-and-threw last 2|3 of last 4|middle tile|last 3 discards all|honour in last|first discard|first honour|melded within|has melds, none)/.test(g));
    if (anyNew) add(`ANY new public signal|${s.stage}`, s.ready, win);
    const nearReady = s.sig.includes('existing read: near') || s.sig.includes('existing read: ready');
    if (nearReady || anyNew) add(`existing near/ready OR any new|${s.stage}`, s.ready, win);
    if (nearReady) add(`existing near/ready|${s.stage}`, s.ready, win);
  }
}

const pct = (x: number) => (100 * x).toFixed(1) + '%';
const out: string[] = [];
out.push(`# Threat signals (${hands} hands, seed ${seed0}, ${draws} draws, ${((Date.now() - t0) / 1000).toFixed(0)}s)`);
out.push('');
out.push('Per stage: fires = share of opponent snapshots where the signal is on; ready = P(opponent is one tile from a standard win); lift = ready / stage base; win = P(opponent wins the hand).');
out.push('');
const names = [...new Set([...tally.keys()].map(k => k.split('|')[0]!))].filter(n => n !== 'BASE');
for (const st of STAGES) {
  const base = tally.get(`BASE|${st}`);
  if (!base) continue;
  out.push(`## ${st} (${base.n} snapshots; base ready ${pct(base.ready / base.n)}, base win ${pct(base.win / base.n)})`);
  out.push('');
  out.push('| signal | fires | ready | lift | win | n |');
  out.push('|---|---|---|---|---|---|');
  const rows = names.map(n => ({ n, c: tally.get(`${n}|${st}`) })).filter(r => r.c && r.c.n >= 30) as { n: string; c: Cnt }[];
  rows.sort((a, b) => (b.c.ready / b.c.n) - (a.c.ready / a.c.n));
  for (const r of rows) {
    const rd = r.c.ready / r.c.n, br = base.ready / base.n;
    out.push(`| ${r.n} | ${pct(r.c.n / base.n)} | ${pct(rd)} | ${(rd / br).toFixed(2)}x | ${pct(r.c.win / r.c.n)} | ${r.c.n} |`);
  }
  out.push('');
}
// recall of ready snapshots
out.push('## Recall: share of truly-ready snapshots flagged');
out.push('');
out.push('| group | early | mid | late |');
out.push('|---|---|---|---|');
for (const g of ['existing near/ready', 'ANY new public signal', 'existing near/ready OR any new']) {
  const cell = (st: Stage) => { const c = tally.get(`${g}|${st}`), b = tally.get(`BASE|${st}`); return c && b && b.ready ? `${pct(c.ready / b.ready)} of ready (flags ${pct(c.n / b.n)} of all, precision ${pct(c.ready / c.n)})` : '-'; };
  out.push(`| ${g} | ${cell('early')} | ${cell('mid')} | ${cell('late')} |`);
}
console.log(out.join('\n'));
