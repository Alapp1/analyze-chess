// Compares our accuracy with chess.com's on your games, and searches for formula settings
// that match it best.
//
//   bun run calibrate-accuracy [--analyze N] [--nodes 4e6]
//
// --analyze N first analyzes up to N more of your games that have a chess.com accuracy (newest
// first), using the app's settings so the results also fill the app's cache.
// Settings are tuned on half the games and checked on the other half, to catch overfitting.
import {
  analysisKey,
  analyzeGame,
  gameAccuracy,
  LICHESS_ACCURACY,
  parseGame,
  positionExpectedPoints,
  type AccuracyOptions,
  type GameAnalysis,
  type GameSummary,
  type ParsedGame,
} from '@app/core';
import { parseArgs } from 'node:util';
import { loadOpenings } from '../src/book.ts';
import { SqliteAnalysisCache } from '../src/cache/sqlite.ts';
import { APP_DB_PATH, migrateLegacyDb } from '../src/config.ts';
import { openDb } from '../src/db.ts';
import { StockfishEngine } from '../src/engine/stockfish.ts';

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: { analyze: { type: 'string', default: '0' }, nodes: { type: 'string', default: '4e6' } },
});
const settings = { nodes: Math.round(Number(values.nodes)), multiPv: 3 };

migrateLegacyDb();
const db = openDb(APP_DB_PATH);
const cache = new SqliteAnalysisCache(db);
const { book } = await loadOpenings();
const engine = await StockfishEngine.start();

interface Sample {
  summary: GameSummary;
  game: ParsedGame;
}
const samples: Sample[] = [];
for (const { json } of db.query<{ json: string }, []>('SELECT json FROM game_summary ORDER BY end_time DESC').all()) {
  const summary = JSON.parse(json) as GameSummary;
  if (!summary.sourceAccuracy) continue;
  try {
    const game = parseGame(summary.pgn);
    if (game.moves.length >= 12) samples.push({ summary, game });
  } catch {
    // unreadable PGN: skip
  }
}

const analyses = new Map<string, GameAnalysis>();
for (const s of samples) {
  const a = (await cache.getGame(analysisKey(engine.id, settings, s.game))) as GameAnalysis | null;
  if (a) analyses.set(s.summary.id, a);
}

const toAnalyze = samples.filter((s) => !analyses.has(s.summary.id)).slice(0, Number(values.analyze));
for (const [i, s] of toAnalyze.entries()) {
  const started = performance.now();
  const a = await analyzeGame(s.game, { engine, cache, isBook: book.isBook }, settings);
  analyses.set(s.summary.id, a);
  console.log(`analyzed ${i + 1}/${toAnalyze.length}: ${s.summary.white.username} vs ${s.summary.black.username} (${s.game.moves.length} plies, ${((performance.now() - started) / 1000).toFixed(0)}s)`);
}
await engine.close();

// One data point per player per game: (ours, chess.com).
interface Point {
  game: number;
  label: string;
  cc: number;
  whiteWin: number[];
  movers: ('white' | 'black')[];
  forced: boolean[];
  book: boolean[];
  color: 'white' | 'black';
}
const points: Point[] = [];
let gi = 0;
for (const s of samples) {
  const a = analyses.get(s.summary.id);
  if (!a) continue;
  const whiteWin = a.positions.map((p) => positionExpectedPoints(p, 'white') * 100);
  for (const color of ['white', 'black'] as const) {
    points.push({
      game: gi,
      label: `${s.summary.timeClass.padEnd(6)} ${s.summary[color].username.slice(0, 16).padEnd(16)} (${color[0]})`,
      cc: s.summary.sourceAccuracy![color],
      whiteWin,
      movers: a.moves.map((m) => m.color),
      forced: a.moves.map((m) => m.forced),
      book: a.moves.map((m) => m.label === 'book'),
      color,
    });
  }
  gi++;
}
console.log(`\n${gi} games, ${points.length} player-games with chess.com accuracy\n`);
if (points.length < 6) {
  console.log('Not enough data. Run with --analyze N to analyze more games.');
  process.exit(0);
}

interface Variant {
  opts: AccuracyOptions;
  includeBook: boolean;
}
const ours = (p: Point, v: Variant) =>
  gameAccuracy(p.whiteWin, p.movers, p.movers.map((_, i) => !p.forced[i] && (v.includeBook || !p.book[i])), v.opts)[p.color] ?? 0;

function score(v: Variant, subset: Point[]) {
  const errs = subset.map((p) => ours(p, v) - p.cc);
  return {
    mae: errs.reduce((a, e) => a + Math.abs(e), 0) / errs.length,
    bias: errs.reduce((a, e) => a + e, 0) / errs.length,
  };
}

const variants: Variant[] = [];
for (const k of [0.015, 0.02, 0.025, 0.03, 0.035, 0.04, LICHESS_ACCURACY.k, 0.05])
  for (const bonus of [0, 1, 3, 5])
    for (const aggregate of ['lichess', 'weighted', 'mean'] as const)
      for (const includeBook of [false, true]) variants.push({ opts: { k, bonus, aggregate }, includeBook });

const train = points.filter((p) => p.game % 2 === 0);
const test = points.filter((p) => p.game % 2 === 1);
const describe = (v: Variant) => `k=${v.opts.k.toFixed(4)} bonus=${v.opts.bonus} ${v.opts.aggregate.padEnd(8)} book=${v.includeBook ? 'in ' : 'out'}`;
const fmt = (x: number) => x.toFixed(1).padStart(5);

const current: Variant = { opts: LICHESS_ACCURACY, includeBook: false };
const ranked = variants.map((v) => ({ v, train: score(v, train), test: score(v, test), all: score(v, points) })).sort((a, b) => a.train.mae - b.train.mae);

console.log('variant                                      train MAE  test MAE  all MAE  bias');
const row = (label: string, r: { train: { mae: number }; test: { mae: number }; all: { mae: number; bias: number } }) =>
  console.log(`${label.padEnd(44)} ${fmt(r.train.mae)}    ${fmt(r.test.mae)}   ${fmt(r.all.mae)}  ${r.all.bias >= 0 ? '+' : ''}${r.all.bias.toFixed(1)}`);
row(`CURRENT  ${describe(current)}`, { train: score(current, train), test: score(current, test), all: score(current, points) });
for (const r of ranked.slice(0, 10)) row(describe(r.v), r);

const best = ranked[0]!.v;
console.log(`\nper player-game (chess.com / current / best):`);
for (const p of points) console.log(`  ${p.label}  ${fmt(p.cc)}  ${fmt(ours(p, current))}  ${fmt(ours(p, best))}`);
console.log(`\nbest: ${JSON.stringify(best)}`);
