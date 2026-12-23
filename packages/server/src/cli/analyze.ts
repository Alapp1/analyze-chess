// bun analyze <file.pgn | -> [--nodes 4e6] [--multipv 3] [--threads N] [--json] [--no-cache]
import { analyzeGame, formatScore, parseGame, type GameAnalysis, type Label, type LabeledMove } from '@app/core';
import { mkdirSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { loadBook } from '../book.ts';
import { APP_DB_PATH, DATA_DIR, migrateLegacyDb } from '../config.ts';
import { SqliteAnalysisCache } from '../cache/sqlite.ts';
import { StockfishEngine } from '../engine/stockfish.ts';

const USAGE = `usage: bun analyze <file.pgn | -> [options]

  --nodes N      node budget per position (default 4000000)
  --multipv N    engine lines per position (default 3)
  --threads N    Stockfish threads (default: cores - 1)
  --json         print the full analysis as JSON
  --no-cache     ignore and don't write the analysis cache`;


const LABEL_TEXT: Record<Label, string> = {
  book: 'Book',
  brilliant: 'Brilliant !!',
  great: 'Great !',
  best: 'Best ★',
  excellent: 'Excellent',
  good: 'Good',
  inaccuracy: 'Inaccuracy ?!',
  mistake: 'Mistake ?',
  miss: 'Miss ✗',
  blunder: 'Blunder ??',
};
const LABEL_ORDER = Object.keys(LABEL_TEXT) as Label[];

function moveText(m: LabeledMove): string {
  return `${m.moveNumber}${m.color === 'white' ? '.' : '...'} ${m.san}`;
}

export function renderTable(a: GameAnalysis): string {
  const out: string[] = [];
  const h = a.headers;
  if (h.White || h.Black) out.push(`${h.White ?? '?'} (${h.WhiteElo ?? '?'}) vs ${h.Black ?? '?'} (${h.BlackElo ?? '?'})  ${h.Result ?? ''}`, '');
  for (const m of a.moves) {
    const score = m.scoreAfter ? formatScore(m.scoreAfter) : '';
    const best = m.label !== 'best' && m.label !== 'book' && m.bestSan && m.bestUci !== m.uci ? `best ${m.bestSan}` : '';
    out.push(`${moveText(m).padEnd(14)} ${LABEL_TEXT[m.label].padEnd(14)} ${score.padStart(7)}  ${best}`);
  }
  out.push('');
  const fmt = (x: number | null) => (x === null ? '—' : x.toFixed(1));
  out.push(`Accuracy   White ${fmt(a.accuracy.white).padStart(5)}   Black ${fmt(a.accuracy.black).padStart(5)}`);
  for (const label of LABEL_ORDER) {
    const w = a.moves.filter((m) => m.color === 'white' && m.label === label).length;
    const b = a.moves.filter((m) => m.color === 'black' && m.label === label).length;
    if (w || b) out.push(`  ${LABEL_TEXT[label].padEnd(14)} ${String(w).padStart(3)}   ${String(b).padStart(3)}`);
  }
  out.push('', `${a.engineId}, ${a.settings.nodes.toLocaleString()} nodes, MultiPV ${a.settings.multiPv}`);
  return out.join('\n');
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    args: Bun.argv.slice(2),
    allowPositionals: true,
    options: {
      nodes: { type: 'string', default: '4e6' },
      multipv: { type: 'string', default: '3' },
      threads: { type: 'string' },
      json: { type: 'boolean', default: false },
      'no-cache': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const file = positionals[0];
  if (values.help || !file) {
    console.error(USAGE);
    return values.help ? 0 : 2;
  }

  const text = file === '-' ? await Bun.stdin.text() : await Bun.file(file).text();
  const game = parseGame(text);
  const settings = { nodes: Math.round(Number(values.nodes)), multiPv: Number(values.multipv) };
  if (!(settings.nodes > 0) || !(settings.multiPv >= 1)) throw new Error('--nodes and --multipv must be positive numbers');

  const engine = await StockfishEngine.start({ threads: values.threads ? Number(values.threads) : undefined });
  let cache: SqliteAnalysisCache | undefined;
  if (!values['no-cache']) {
    mkdirSync(DATA_DIR, { recursive: true });
    migrateLegacyDb();
    cache = new SqliteAnalysisCache(APP_DB_PATH);
  }

  try {
    const started = performance.now();
    const isTty = process.stderr.isTTY;
    const analysis = await analyzeGame(game, { engine, cache, isBook: await loadBook() }, settings, ({ done, total }) => {
      if (isTty) process.stderr.write(`\ranalyzing ${done}/${total}`);
    });
    if (isTty) process.stderr.write(`\r${' '.repeat(30)}\r`);
    console.error(`done in ${((performance.now() - started) / 1000).toFixed(1)}s`);
    console.log(values.json ? JSON.stringify(analysis, null, 2) : renderTable(analysis));
  } finally {
    cache?.close();
    await engine.close();
  }
  return 0;
}

if (import.meta.main) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      console.error(`error: ${err instanceof Error ? err.message : err}`);
      process.exit(1);
    },
  );
}
