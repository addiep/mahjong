/**
 * Calibration check (2026-12-18). How good are the table reads, measured against the real hands?
 * The simulator sees every hand; the AI reads only public information.
 *
 * A. Holdings: for each opponent and tile kind, expected copies held (uniform spread of the
 *    unseen copies over the wall and the opponents' hands) v actual copies, split by what the
 *    inference engine thought the opponent was collecting.
 * B. Threat: P(this opponent wins the hand) by the closeness read, and for "no melds, late".
 * C. Target: does the top guess match the suit the opponent's final hand is mostly made of?
 *    Also: a suit never discarded, and a pair of an honour thrown away.
 *
 * npx tsx src/ai/calibration-check.ts <hands> [seed]
 */
import { buildWall } from '../wall.js';
import { createGameState, DEFAULT_CONFIG, GameConfig, GameState, SeatIndex, ClaimDecision } from '../game-state.js';
import { GameRunner, PlayerController } from '../game-runner.js';
import { DiscardAction } from '../turn-engine.js';
import { HeuristicController } from './heuristic-controller.js';
import { inferTable } from '../inference.js';
import { buildScanContext } from './targets.js';
import { makeTuning } from './tuning.js';
import { indexKey, TILE_INDEX_COUNT } from './shanten.js';
import { tileKey, isSuited, isHonour, SUITS, type Tile, type TileKey } from '../tiles.js';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

type Stage = 'early' | 'mid' | 'late';
const stageOf = (live: number): Stage => (live >= 60 ? 'early' : live >= 30 ? 'mid' : 'late');
const STAGES: Stage[] = ['early', 'mid', 'late'];

// ── A. holdings ─────────────────────────────────────────────
interface Acc { n: number; exp: number; act: number }
const holdings = new Map<string, Acc>();
function addH(key: string, exp: number, act: number) {
  const a = holdings.get(key) ?? { n: 0, exp: 0, act: 0 };
  a.n += 1; a.exp += exp; a.act += act; holdings.set(key, a);
}

// ── B / C snapshots, labelled when the hand ends ───────────────
interface Snap {
  opp: number; stage: Stage; level: string; melds: number;
  topKind: string | null; topConf: string | null;
  meldsTop: number; discTop: number; discOther: number; topScore: number;
}
interface Event { opp: number; type: string; label: string; stage: Stage }
let snaps: Snap[] = [];
let events: Event[] = [];
let seenEv = new Set<string>();

interface Count { n: number; hit: number }
const tally = new Map<string, Count>();
function addT(key: string, hit: boolean) {
  const c = tally.get(key) ?? { n: 0, hit: 0 };
  c.n += 1; if (hit) c.hit += 1; tally.set(key, c);
}

function ownCount(state: GameState, seat: number, key: TileKey): number {
  let n = 0; for (const t of state.players[seat]!.concealed) if (tileKey(t) === key) n += 1; return n;
}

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
    const ctx = buildScanContext(state, seat);
    const live = state.wall.live.length;
    const stage = stageOf(live);
    const opps = state.players.filter(p => p.seat !== seat);
    const slots = live + state.wall.dead.length + opps.reduce((t, p) => t + p.concealed.length, 0);
    const log = state.discardLog ?? [];

    for (const o of opps) {
      const inf = table.players.find(p => p.seat === o.seat)!;
      const top = inf.topGuesses[0];
      const mineAll = log.filter(e => e.seat === o.seat);
      const tk = top?.kind;
      const meldsTop = o.melds.filter(m => { const t0 = m.tiles[0]; return t0 && isSuited(t0) && t0.suit === tk; }).length;
      const discTop = mineAll.filter(e => isSuited(e.tile) && e.tile.suit === tk).length;
      const discOther = mineAll.filter(e => isSuited(e.tile) && e.tile.suit !== tk).length;
      snaps.push({ opp: o.seat, stage, level: inf.closeness.level, melds: o.melds.length, topKind: top?.kind ?? null, topConf: top?.confidence ?? null, meldsTop, discTop, discOther, topScore: top?.score ?? 0 });

      // A. holdings, every kind
      const held = new Map<TileKey, number>();
      for (const t of o.concealed) held.set(tileKey(t), (held.get(tileKey(t)) ?? 0) + 1);
      for (let i = 0; i < TILE_INDEX_COUNT; i++) {
        const k = indexKey(i);
        const u = ctx.copiesLeft(k);
        const exp = u * o.concealed.length / slots;
        const act = held.get(k) ?? 0;
        const suit = k.startsWith('suited:') ? k.split(':')[1]! : 'honours';
        const g = inf.topGuesses.find(x => x.kind === suit);
        const conf = g ? g.confidence : 'none';
        const isTop = g && inf.topGuesses[0] === g ? 'top' : 'other';
        const own = ownCount(state, seat, k);
        addH(`all|${stage}`, exp, act);
        addH(`read ${conf}|${stage}`, exp, act);
        addH(`readtop ${g ? isTop : 'none'}|${stage}`, exp, act);
        if (own >= 2 && u === 4 - own) addH(`I hold ${own}, none seen, opp read ${conf}|${stage}`, exp, act);
        if (own >= 2 && u === 4 - own) addH(`I hold ${own}, none seen, opp read ${conf}|all`, exp, act);
        addH(`read ${conf}|all`, exp, act);
        addH(`all|all`, exp, act);
      }

      // C2: a suit never discarded, first time the opponent has >= 6 discards
      const mine = log.filter(e => e.seat === o.seat);
      if (mine.length >= 6 && !seenEv.has(`c2:${o.seat}`)) {
        seenEv.add(`c2:${o.seat}`);
        for (const s of SUITS) if (!mine.some(e => isSuited(e.tile) && e.tile.suit === s)) events.push({ opp: o.seat, type: 'nodiscard', label: s, stage });
        events.push({ opp: o.seat, type: 'sixdiscards', label: 'x', stage });
      }
      // C3: a pair of one honour thrown, other two copies not both seen
      const cnt = new Map<TileKey, number>();
      for (const e of mine) if (isHonour(e.tile)) cnt.set(tileKey(e.tile), (cnt.get(tileKey(e.tile)) ?? 0) + 1);
      for (const [k, n] of cnt) {
        if (n >= 2 && ctx.copiesLeft(k) + ownCount(state, seat, k) >= 2 && !seenEv.has(`c3:${o.seat}:${k}`)) {
          seenEv.add(`c3:${o.seat}:${k}`);
          events.push({ opp: o.seat, type: 'honourpair', label: k, stage });
        }
      }
    }
  }
}

function finalTiles(state: GameState, seat: number): Tile[] {
  const p = state.players[seat]!;
  return [...p.concealed, ...p.melds.flatMap(m => m.tiles)].filter(t => isSuited(t) || isHonour(t));
}
function dominant(tiles: Tile[]): { suit: string | null; share: number; honours: number } {
  const c: Record<string, number> = { bamboo: 0, characters: 0, circles: 0 };
  let h = 0;
  for (const t of tiles) { if (isSuited(t)) c[t.suit]! += 1; else h += 1; }
  const best = Object.entries(c).sort((a, b) => b[1] - a[1])[0]!;
  return { suit: best[0], share: tiles.length ? best[1] / tiles.length : 0, honours: h };
}

const [hands = 500, seed0 = 52000] = process.argv.slice(2).map(Number);
const config: GameConfig = { ...DEFAULT_CONFIG, payingSystem: 'pool', knittingEnabled: process.env.CAL_KNIT === '1' };
let draws = 0;
const t0 = Date.now();
for (let k = 0; k < hands; k++) {
  snaps = []; events = []; seenEv = new Set();
  const real = Math.random; Math.random = mulberry32(seed0 + k);
  let state: GameState;
  try { state = createGameState(config, buildWall(4, false), ['A', 'B', 'C', 'D']); } finally { Math.random = real; }
  const final = await new GameRunner(state, [0, 1, 2, 3].map(i => new Probe(i as SeatIndex))).run();
  const hr = final.handResult!;
  const winner = hr.reason === 'win' ? hr.winnerSeat : null;
  if (winner === null) draws += 1;
  const fin = [0, 1, 2, 3].map(s => dominant(finalTiles(final, s)));

  // B. threat
  for (const s of snaps) {
    const win = winner === s.opp;
    addT(`B level ${s.level}|${s.stage}`, win);
    addT(`B level ${s.level}|all`, win);
    addT(`B all|${s.stage}`, win);
    if (s.melds === 0) addT(`B no melds|${s.stage}`, win); else addT(`B has melds|${s.stage}`, win);
    // C1: top guess v final suit
    if (s.topKind && ['bamboo', 'characters', 'circles'].includes(s.topKind)) {
      const f = fin[s.opp]!;
      addT(`C1 top guess suit, conf ${s.topConf}: final main suit is that suit|${s.stage}`, f.suit === s.topKind);
      addT(`C1 top guess suit, conf ${s.topConf}: final hand >=70% that suit|${s.stage}`, f.suit === s.topKind && f.share >= 0.7);
      if (s.topConf === 'medium') addT(`D medium: score ${s.topScore}, melds in suit ${s.meldsTop}, discards of suit ${Math.min(s.discTop, 4)}, of others ${Math.min(s.discOther, 6)}|main`, f.suit === s.topKind);
    }
  }
  // C2 / C3 events
  const baseDomShare: boolean[] = fin.map(f => f.share >= 0.7);
  for (const e of events) {
    const f = fin[e.opp]!;
    if (e.type === 'nodiscard') {
      addT(`C2 suit never discarded in 6+ discards (final main suit is it)`, f.suit === e.label);
      addT(`C2 suit never discarded in 6+ discards (final hand >=70% it)`, f.suit === e.label && f.share >= 0.7);
    } else if (e.type === 'sixdiscards') {
      addT(`C2 baseline: any given suit is final main suit`, true); // placeholder, replaced below
    } else if (e.type === 'honourpair') {
      addT(`C3 threw a pair of one honour (final hand has no honours)`, f.honours === 0);
      addT(`C3 threw a pair of one honour (final hand >=70% one suit)`, baseDomShare[e.opp]!);
    }
  }
  // baselines
  for (const e of events) if (e.type === 'sixdiscards') {
    const f = fin[e.opp]!;
    for (const s of SUITS) {
      addT(`C2 base: any suit, opp with 6+ discards (final main suit is it)`, f.suit === s);
      addT(`C2 base: any suit, opp with 6+ discards (final hand >=70% it)`, f.suit === s && f.share >= 0.7);
    }
    addT(`C3 base: opp with 6+ discards (final hand has no honours)`, f.honours === 0);
    addT(`C3 base: opp with 6+ discards (final hand >=70% one suit)`, f.share >= 0.7);
  }
  tally.delete(`C2 baseline: any given suit is final main suit`);
}

// ── Report ───────────────────────────────────────────────────
const out: string[] = [];
const P = (s = '') => out.push(s);
const pct = (x: number) => (100 * x).toFixed(1) + '%';
P(`# Calibration check (${hands} hands, seed ${seed0}, ${draws} draws, ${((Date.now() - t0) / 1000).toFixed(0)}s)`);
P('');
P('## A. Opponent holdings: actual copies held / copies expected from a uniform spread');
P('Ratio 1.00 = the uniform spread is right; above 1 = the opponent holds more of these than chance.');
P('');
P('| group | early | mid | late | all (n tile-reads) |');
P('|---|---|---|---|---|');
const keysA = [...new Set([...holdings.keys()].map(k => k.split('|')[0]!))];
for (const g of keysA) {
  const cell = (st: string) => { const a = holdings.get(`${g}|${st}`); return a && a.exp > 0 ? `${(a.act / a.exp).toFixed(2)} (n ${a.n})` : '-'; };
  P(`| ${g} | ${cell('early')} | ${cell('mid')} | ${cell('late')} | ${cell('all')} |`);
}
P('');
P('## B. Does the closeness read predict who wins?');
P('');
P('| group | early | mid | late |');
P('|---|---|---|---|');
const keysB = [...new Set([...tally.keys()].filter(k => k.startsWith('B ')).map(k => k.split('|')[0]!))];
for (const g of keysB) {
  const cell = (st: string) => { const c = tally.get(`${g}|${st}`); return c ? `${pct(c.hit / c.n)} (n ${c.n})` : '-'; };
  P(`| ${g.slice(2)} | ${cell('early')} | ${cell('mid')} | ${cell('late')} |`);
}
P('');
P('## C. Target reads v the real final hand');
P('');
P('| test | stage | rate | n |');
P('|---|---|---|---|');
for (const [k, c] of [...tally.entries()].filter(([k]) => k.startsWith('C')).sort()) {
  const [name, stage] = k.split('|');
  P(`| ${name} | ${stage ?? ''} | ${pct(c.hit / c.n)} | ${c.n} |`);
}
P('');
P('## D. Medium top-guess suit reads: how often the final main suit matches, by cause');
P('');
P('| case | right | n |');
P('|---|---|---|');
for (const [k, c] of [...tally.entries()].filter(([k]) => k.startsWith('D ')).sort((a, b) => b[1].n - a[1].n)) {
  P(`| ${k.slice(2).split('|')[0]} | ${pct(c.hit / c.n)} | ${c.n} |`);
}
console.log(out.join('\n'));
