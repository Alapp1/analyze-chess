import { Database } from 'bun:sqlite';
import type { AnalysisCache, PositionEval } from '@app/core';
import { openDb } from '../db.ts';

/** AnalysisCache on SQLite. Takes a path (":memory:" for tests) or an open database. */
export class SqliteAnalysisCache implements AnalysisCache {
  private db: Database;

  constructor(pathOrDb: string | Database) {
    this.db = typeof pathOrDb === 'string' ? openDb(pathOrDb) : pathOrDb;
    this.db.run(`CREATE TABLE IF NOT EXISTS game_analysis (
      key TEXT PRIMARY KEY, json TEXT NOT NULL, created_at INTEGER NOT NULL)`);
    this.db.run(`CREATE TABLE IF NOT EXISTS position_eval (
      key TEXT PRIMARY KEY, json TEXT NOT NULL, created_at INTEGER NOT NULL)`);
  }

  private get(table: string, key: string): unknown | null {
    const row = this.db.query<{ json: string }, [string]>(`SELECT json FROM ${table} WHERE key = ?`).get(key);
    return row ? JSON.parse(row.json) : null;
  }

  private put(table: string, key: string, value: unknown): void {
    this.db
      .query(`INSERT OR REPLACE INTO ${table} (key, json, created_at) VALUES (?, ?, ?)`)
      .run(key, JSON.stringify(value), Date.now());
  }

  async getGame(key: string) {
    return this.get('game_analysis', key);
  }
  async putGame(key: string, analysis: unknown) {
    this.put('game_analysis', key, analysis);
  }
  async getPosition(key: string) {
    return this.get('position_eval', key) as PositionEval | null;
  }
  async putPosition(key: string, evaluation: PositionEval) {
    this.put('position_eval', key, evaluation);
  }

  close(): void {
    this.db.close();
  }
}
