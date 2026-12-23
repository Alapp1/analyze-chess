// Pure view logic, kept out of components so it can be unit-tested.
import {
  colorOf,
  formatScore,
  outcomeOf,
  playUci,
  positionExpectedPoints,
  pvToSan,
  turnOf,
  type PlayedMove,
  type PositionEval,
  type AnalysisState,
  type Color,
  type GameListItem,
  type Label,
  type LabeledMove,
  type Outcome,
  type ParsedGame,
} from '@app/core';

/** `glyph` is the text symbol; render symbols with <LabelGlyph>, which draws "excellent" and "book" as icons. */
export const LABEL_META: Record<Label, { text: string; glyph: string; color: string }> = {
  brilliant: { text: 'Brilliant', glyph: '!!', color: '#1bada6' },
  great: { text: 'Great', glyph: '!', color: '#5c8bb0' },
  best: { text: 'Best', glyph: '★', color: '#81b64c' },
  excellent: { text: 'Excellent', glyph: '👍', color: '#96bc4b' },
  good: { text: 'Good', glyph: '✓', color: '#95b776' },
  book: { text: 'Book', glyph: '📖', color: '#a88865' },
  inaccuracy: { text: 'Inaccuracy', glyph: '?!', color: '#f7c631' },
  mistake: { text: 'Mistake', glyph: '?', color: '#e69f00' },
  miss: { text: 'Miss', glyph: '✗', color: '#ee6b55' },
  blunder: { text: 'Blunder', glyph: '??', color: '#ca3431' },
};

/** Order labels appear in the summary table. */
export const LABEL_ORDER: Label[] = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'];

export interface MoveCell {
  ply: number;
  san: string;
  label?: Label;
}

export interface MoveRow {
  number: number;
  white?: MoveCell;
  black?: MoveCell;
}

/** Groups moves into numbered rows ("12. e4 e5"), attaching labels where known. */
export function moveRows(game: ParsedGame, labels: LabeledMove[]): MoveRow[] {
  const byPly = new Map(labels.map((l) => [l.ply, l.label]));
  const rows: MoveRow[] = [];
  for (const m of game.moves) {
    const cell: MoveCell = { ply: m.ply, san: m.san, label: byPly.get(m.ply) };
    let row = rows.at(-1);
    if (!row || row.number !== m.moveNumber || (m.color === 'white' && row.white)) {
      row = { number: m.moveNumber };
      rows.push(row);
    }
    row[m.color] = cell;
  }
  return rows;
}

/** FEN shown at `ply` (0 = starting position). */
export function fenAt(game: ParsedGame, ply: number): string {
  return ply === 0 ? game.startFen : game.moves[ply - 1]!.fenAfter;
}

/** Squares to highlight for the move that led to `ply`, as chessground keys. */
export function lastMoveAt(game: ParsedGame, ply: number): [string, string] | undefined {
  const uci = game.moves[ply - 1]?.uci;
  return uci ? [uci.slice(0, 2), uci.slice(2, 4)] : undefined;
}

/** One-line explanation of a labeled move: "Nf6 is a mistake. Best was Qf6." */
export function moveComment(m: LabeledMove): string {
  const name = LABEL_META[m.label].text.toLowerCase();
  const article = /^[aeiou]/.test(name) ? 'an' : 'a';
  switch (m.label) {
    case 'book':
      return `${m.san} is a book move.`;
    case 'best':
      return m.forced ? `${m.san} was the only legal move.` : `${m.san} is the best move.`;
    case 'brilliant':
    case 'great':
      return `${m.san} is ${article} ${name} move!`;
    case 'miss':
      return `${m.san} misses the chance to punish the last move.${m.bestSan ? ` Best was ${m.bestSan}.` : ''}`;
    default:
      return `${m.san} is ${article} ${name}.${m.bestSan && m.bestUci !== m.uci ? ` Best was ${m.bestSan}.` : ''}`;
  }
}

export function scoreText(m: LabeledMove | undefined): string {
  return m?.scoreAfter ? formatScore(m.scoreAfter) : '';
}

/** Counts of each label for each color. */
export function labelCounts(moves: LabeledMove[]): Record<Label, Record<Color, number>> {
  const out = Object.fromEntries(LABEL_ORDER.map((l) => [l, { white: 0, black: 0 }])) as Record<Label, Record<Color, number>>;
  for (const m of moves) out[m.label][m.color]++;
  return out;
}

export interface GameRowView {
  id: string;
  when: string;
  timeClass: string;
  myColor: Color;
  me: { name: string; rating: number };
  opponent: { name: string; rating: number };
  outcome: Outcome;
  /** Our accuracy: me / opponent. */
  accuracy: { me: number | null; opponent: number | null } | null;
  chesscomAccuracy: { me: number; opponent: number } | null;
  status: string;
}

export function statusText(a: AnalysisState): string {
  switch (a.state) {
    case 'none':
      return '';
    case 'queued':
      return 'Queued';
    case 'running':
      return a.total ? `Analyzing ${Math.round((a.done / a.total) * 100)}%` : 'Analyzing';
    case 'done':
      return '';
    case 'error':
      return 'Error';
  }
}

export function formatWhen(endTime: number, now: number): string {
  const d = new Date(endTime);
  const n = new Date(now);
  const sameDay = d.toDateString() === n.toDateString();
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (sameDay) return `Today ${time}`;
  const yesterday = new Date(now - 86_400_000);
  if (d.toDateString() === yesterday.toDateString()) return `Yesterday ${time}`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() !== n.getFullYear() ? { year: 'numeric' } : {}) });
}

export function gameRow(item: GameListItem, username: string, now: number): GameRowView {
  const s = item.summary;
  const myColor = colorOf(s, username) ?? 'white';
  const oppColor: Color = myColor === 'white' ? 'black' : 'white';
  const accuracy =
    item.analysis.state === 'done' ? { me: item.analysis.accuracy[myColor], opponent: item.analysis.accuracy[oppColor] } : null;
  return {
    id: s.id,
    when: formatWhen(s.endTime, now),
    timeClass: s.timeClass,
    myColor,
    me: { name: s[myColor].username, rating: s[myColor].rating },
    opponent: { name: s[oppColor].username, rating: s[oppColor].rating },
    outcome: outcomeOf(s[myColor].result),
    accuracy,
    chesscomAccuracy: s.sourceAccuracy ? { me: s.sourceAccuracy[myColor], opponent: s.sourceAccuracy[oppColor] } : null,
    status: statusText(item.analysis),
  };
}

export function formatAccuracy(x: number | null | undefined): string {
  return x === null || x === undefined ? '—' : x.toFixed(1);
}

// ---------- Evaluation display ----------

/** White's win% (0..100) for an evaluated position, or null if not evaluated yet. */
export function whiteWin(ev: PositionEval | undefined): number | null {
  if (!ev || (!ev.terminal && ev.lines.length === 0)) return null;
  return positionExpectedPoints(ev, 'white') * 100;
}

/** Short eval text: "+0.35", "M3", or the result for a finished game. */
export function evalText(ev: PositionEval | undefined): string {
  if (!ev) return '';
  if (ev.terminal === 'checkmate') return turnOf(ev.fen) === 'white' ? '0-1' : '1-0';
  if (ev.terminal) return '½-½';
  const best = ev.lines[0];
  return best ? formatScore(best.score) : '';
}

export interface EngineLineView {
  score: string;
  san: string[];
  firstUci: string;
}

/** The engine's top lines for a position, in SAN. */
export function engineLines(ev: PositionEval | undefined, max = 3, movesPerLine = 10): EngineLineView[] {
  if (!ev) return [];
  return ev.lines.slice(0, max).flatMap((l) =>
    l.moves[0] ? [{ score: formatScore(l.score), san: pvToSan(ev.fen, l.moves, movesPerLine), firstUci: l.moves[0] }] : [],
  );
}

export interface GraphPoint {
  ply: number;
  x: number;
  y: number;
}

/**
 * Points for the eval graph: x spreads plies across `width`, y maps White's win% so that
 * 100% is the top (0) and 0% is the bottom (`height`). Unevaluated positions are skipped.
 */
export function graphPoints(positions: (PositionEval | undefined)[], width: number, height: number): GraphPoint[] {
  const n = Math.max(1, positions.length - 1);
  const out: GraphPoint[] = [];
  positions.forEach((ev, ply) => {
    const w = whiteWin(ev);
    if (w !== null) out.push({ ply, x: (ply / n) * width, y: (1 - w / 100) * height });
  });
  return out;
}

/** SVG path for White's area: from the bottom edge, along the eval line, back to the bottom. */
export function graphAreaPath(points: GraphPoint[], height: number): string {
  if (points.length === 0) return '';
  const line = points.map((p) => `L${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  return `M${points[0]!.x.toFixed(1)},${height} ${line} L${points.at(-1)!.x.toFixed(1)},${height} Z`;
}

/** The ply nearest to x on the graph. */
export function plyAtX(x: number, width: number, total: number): number {
  return Math.max(0, Math.min(total, Math.round((x / width) * total)));
}

/** Arrow for "what should have been played instead" on a move that wasn't the best. */
export function betterMoveArrow(m: LabeledMove | undefined): [string, string] | null {
  if (!m?.bestUci || m.bestUci === m.uci) return null;
  if (m.label === 'best' || m.label === 'book' || m.label === 'great' || m.label === 'brilliant') return null;
  return [m.bestUci.slice(0, 2), m.bestUci.slice(2, 4)];
}

// ---------- Exploration (playing your own moves) ----------

export interface Exploration {
  /** Game ply the exploration branches from. */
  basePly: number;
  line: PlayedMove[];
  /** How many moves of `line` are shown (0 = the branch point). */
  cursor: number;
}

export type BoardMove = { kind: 'game'; ply: number } | { kind: 'explore'; exploration: Exploration };

/** FEN currently shown: the game position, or the exploration position at its cursor. */
export function shownFen(game: ParsedGame, ply: number, exp: Exploration | null): string {
  if (!exp) return fenAt(game, ply);
  return exp.cursor === 0 ? fenAt(game, exp.basePly) : exp.line[exp.cursor - 1]!.fenAfter;
}

/**
 * Applies a move made on the board. Playing the game's own next move just steps forward in the
 * game; anything else starts or extends an exploration (replacing moves after the cursor).
 */
export function applyBoardMove(game: ParsedGame, ply: number, exp: Exploration | null, uci: string): BoardMove {
  const fen = shownFen(game, ply, exp);
  const played = playUci(fen, uci);
  if (!exp) {
    if (game.moves[ply]?.uci === played.uci) return { kind: 'game', ply: ply + 1 };
    return { kind: 'explore', exploration: { basePly: ply, line: [played], cursor: 1 } };
  }
  if (exp.line[exp.cursor]?.uci === played.uci) return { kind: 'explore', exploration: { ...exp, cursor: exp.cursor + 1 } };
  const line = [...exp.line.slice(0, exp.cursor), played];
  return { kind: 'explore', exploration: { ...exp, line, cursor: line.length } };
}

/** Steps within an exploration; stepping back past its start returns null (back to the game). */
export function stepExploration(exp: Exploration, delta: number): Exploration | null {
  const cursor = exp.cursor + delta;
  if (cursor < 0) return null;
  return { ...exp, cursor: Math.min(exp.line.length, cursor) };
}

/** Move-number prefix for a move in an exploration line ("13." or "13..."). */
export function explorationMoveText(m: PlayedMove, index: number): string {
  const [, turn, , , , full] = m.fenBefore.split(' ');
  const num = Number(full);
  if (turn === 'w') return `${num}. ${m.san}`;
  return index === 0 ? `${num}... ${m.san}` : m.san;
}

/** "2026-12" → "December 2026". */
export function formatMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  if (!y || !m) return month;
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

// ---------- Lines (saved items and study) ----------

/**
 * Applies a board move to a line being viewed at `cursor`: replays the existing next move if it
 * matches, otherwise truncates after the cursor and appends. Throws if illegal.
 */
export function lineAfterMove(startFen: string, line: PlayedMove[], cursor: number, uci: string): { line: PlayedMove[]; cursor: number } {
  const fen = cursor === 0 ? startFen : line[cursor - 1]!.fenAfter;
  const played = playUci(fen, uci);
  if (line[cursor]?.uci === played.uci) return { line, cursor: cursor + 1 };
  const next = [...line.slice(0, cursor), played];
  return { line: next, cursor: next.length };
}

/** "1. e4 e5 2. Nf3" for a line (move numbers taken from the FENs). */
export function lineText(line: PlayedMove[], max = Infinity): string {
  const parts = line.slice(0, max).map((m, i) => explorationMoveText(m, i));
  return parts.join(' ') + (line.length > max ? ' …' : '');
}

/** Default name for a new saved item. */
export function defaultSavedName(kind: 'position' | 'line', line: PlayedMove[], sourceTitle?: string): string {
  const what = kind === 'line' && line.length ? lineText(line, 3) : 'Position';
  return sourceTitle ? `${what} (${sourceTitle})` : what;
}

/** Short description of the game a position comes from: "vs kelly · Dec 17". */
export function gameTitle(opponent: string, endTime: number, now: number): string {
  return `vs ${opponent} · ${formatWhen(endTime, now)}`;
}

/**
 * The engine's best line from the position before move `ply` (what should have been played
 * instead), as played moves. Stops at `max` moves or at the first move that isn't legal.
 */
export function bestLineBefore(game: ParsedGame, positions: (PositionEval | undefined)[], ply: number, max = 8): PlayedMove[] {
  if (ply < 1) return [];
  const pv = positions[ply - 1]?.lines[0]?.moves ?? [];
  const out: PlayedMove[] = [];
  let fen = fenAt(game, ply - 1);
  for (const uci of pv.slice(0, max)) {
    try {
      const m = playUci(fen, uci);
      out.push(m);
      fen = m.fenAfter;
    } catch {
      break;
    }
  }
  return out;
}
