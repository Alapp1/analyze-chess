// Starts the local app: `bun run app` (after `bun run build`), or `bun run dev` for development.
import { AnalysisScheduler, APP_NAME, easyRulesFor, QUICK_SETTINGS } from '@app/core';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { startServer } from './api.ts';
import { loadOpenings } from './book.ts';
import { SqliteAnalysisCache } from './cache/sqlite.ts';
import { ChessComSource } from './chesscom.ts';
import { APP_DB_PATH, DATA_DIR, migrateLegacyDb, SYNC_URL } from './config.ts';
import { AppStore, HttpCache, openDb } from './db.ts';
import { StockfishEngine } from './engine/stockfish.ts';
import { LichessExplorer } from './explorer.ts';
import { LocalPlayersService } from './players-service.ts';
import { LocalPuzzleService } from './puzzle-service.ts';
import { LocalSavedService } from './saved-service.ts';
import { ProfileManager, migrateToProfiles } from './profiles.ts';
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
const profilesDir = join(DATA_DIR, 'profiles');
if (migrateToProfiles(db, profilesDir)) console.log('moved your data into the guest profile (.data/profiles/guest.db)');
const store = new AppStore(openDb(':memory:'), db); // personal database set by the active profile
const profiles = new ProfileManager({ shared: db, store, dir: profilesDir, syncUrl: SYNC_URL, port: Number(values.port) });
const engine = await StockfishEngine.start({ threads: values.threads ? Number(values.threads) : undefined });
const openings = await loadOpenings();
const scheduler = new AnalysisScheduler(
  { engine, cache, isBook: openings.book.isBook },
  { nodes: Math.round(Number(values.nodes)), multiPv: 3, easy: easyRulesFor(Math.round(Number(values.nodes))) },
  QUICK_SETTINGS,
);
const source = new ChessComSource({ cache: new HttpCache(db) });
const service = new LocalReviewService({ source, scheduler, cache, store, openings });
const players = new LocalPlayersService({ source, store, review: service });
const explorer = new LichessExplorer({ cache: new HttpCache(db) });
const puzzlesPath = join(DATA_DIR, 'puzzles.db');
const puzzleDb = existsSync(puzzlesPath) ? openDb(puzzlesPath) : null;
const puzzles = new LocalPuzzleService(puzzleDb ? new PuzzleDb(puzzleDb) : null, store);
const saved = new LocalSavedService(store);
const { server, stop } = startServer(service, { port: Number(values.port), puzzles, saved, players, session: profiles, explorer, authCallback: (params) => profiles.completeSignIn(params) });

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
  profiles.close();
  db.close();
  puzzleDb?.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
