// Starts the local app: `bun run app` (after `bun run build`), or `bun run dev` for development.
import { AnalysisScheduler, APP_NAME } from '@app/core';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { startServer } from './api.ts';
import { loadOpenings } from './book.ts';
import { SqliteAnalysisCache } from './cache/sqlite.ts';
import { ChessComSource } from './chesscom.ts';
import { APP_DB_PATH, DATA_DIR, migrateLegacyDb } from './config.ts';
import { AppStore, HttpCache, openDb } from './db.ts';
import { StockfishEngine } from './engine/stockfish.ts';
import { LocalPuzzleService } from './puzzle-service.ts';
import { LocalSavedService } from './saved-service.ts';
import { PuzzleDb } from './puzzles.ts';
import { LocalReviewService } from './service.ts';

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    port: { type: 'string', default: process.env.PORT ?? '4321' },
    nodes: { type: 'string', default: '4e6' },
    threads: { type: 'string' },
  },
});

mkdirSync(DATA_DIR, { recursive: true });
migrateLegacyDb();
const db = openDb(APP_DB_PATH);
const cache = new SqliteAnalysisCache(db);
const store = new AppStore(db);
const engine = await StockfishEngine.start({ threads: values.threads ? Number(values.threads) : undefined });
const openings = await loadOpenings();
const scheduler = new AnalysisScheduler(
  { engine, cache, isBook: openings.book.isBook },
  { nodes: Math.round(Number(values.nodes)), multiPv: 3 },
);
const service = new LocalReviewService({ source: new ChessComSource({ cache: new HttpCache(db) }), scheduler, cache, store, openings });
const puzzlesPath = join(DATA_DIR, 'puzzles.db');
const puzzleDb = existsSync(puzzlesPath) ? openDb(puzzlesPath) : null;
const puzzles = new LocalPuzzleService(puzzleDb ? new PuzzleDb(puzzleDb) : null, store);
const saved = new LocalSavedService(store);
const { server, stop } = startServer(service, { port: Number(values.port), puzzles, saved });

console.log(puzzleDb ? `puzzles: ${(await puzzles.puzzleStatus()).count.toLocaleString()}` : 'puzzles: not imported (run `bun run import-puzzles`)');
console.log(`${APP_NAME} running at http://localhost:${server.port}  (${engine.id}, ${scheduler.settings.nodes.toLocaleString()} nodes)`);

// Pre-analysis on startup, so the newest games are ready before the browser even opens.
if (store.getSettings().username) {
  service.recentGames().then(
    (games) => console.log(`pre-analysis: ${games.filter((g) => g.analysis.state === 'queued' || g.analysis.state === 'running').length} game(s) queued`),
    (err: unknown) => console.warn(`pre-analysis skipped: ${err instanceof Error ? err.message : err}`),
  );
}

async function shutdown() {
  stop();
  await engine.close();
  db.close();
  puzzleDb?.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
