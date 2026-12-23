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
  type ReviewEvent,
  type Color,
  type GameListItem,
  type Label,
  type LabeledMove,
  type Outcome,
  type ParsedGame,
  type GameSummary,
  type OpponentStat,
  type PlayerProfile,
  type PuzzleProfile,
  type GuestData,
  type SyncStatus,
} from '@app/core';

/** `glyph` is the text symbol, if the label has one; <LabelGlyph> draws the others. */
export const LABEL_META: Record<Label, { text: string; glyph: string; color: string }> = {
  brilliant: { text: 'Brilliant', glyph: '!!', color: '#0f97cf' },
  great: { text: 'Great', glyph: '!', color: '#4f74e3' },
  best: { text: 'Best', glyph: '★', color: '#81b64c' },
  excellent: { text: 'Excellent', glyph: '', color: '#96bc4b' },
  good: { text: 'Good', glyph: '✓', color: '#95b776' },
  book: { text: 'Book', glyph: '', color: '#a88865' },
  inaccuracy: { text: 'Inaccuracy', glyph: '?!', color: '#c99400' },
  mistake: { text: 'Mistake', glyph: '?', color: '#ea7317' },
  miss: { text: 'Miss', glyph: '', color: '#dd5597' },
  blunder: { text: 'Blunder', glyph: '??', color: '#d62839' },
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
  /** Percent done of the full analysis, while `accuracy` is still the quick pass's. */
  refining: number | null;
}

export function statusText(a: AnalysisState): string {
  switch (a.state) {
    case 'none':
      return '';
    case 'queued':
      return 'Queued';
    case 'running':
      return a.total ? `${a.phase === 'refining' ? 'Refining' : 'Analyzing'} ${Math.round((a.done / a.total) * 100)}%` : 'Analyzing';
    case 'done':
      return '';
    case 'error':
      return 'Error';
  }
}

type Accuracy = { white: number | null; black: number | null };

/** The accuracy to show in lists: the finished analysis's, or the quick pass's while the full one refines it. */
export function shownAccuracy(a: AnalysisState): Accuracy | null {
  return ('accuracy' in a && a.accuracy) || null;
}

/** How far the full analysis is (0..100) while the quick pass's accuracy shows, else null. */
export function refiningPercent(a: AnalysisState): number | null {
  if ((a.state !== 'running' && a.state !== 'queued') || !a.accuracy) return null;
  return a.total ? Math.round((a.done / a.total) * 100) : 0;
}

/** A list item's analysis state after a review event, keeping the quick pass's accuracy while it's refined. */
export function analysisAfter(prev: AnalysisState, e: Exclude<ReviewEvent, { type: 'done' }>): AnalysisState {
  if (e.type === 'status') return e.status;
  if (e.type === 'provisional') return { state: 'running', done: 0, total: e.analysis.positions.length, phase: 'refining', accuracy: e.analysis.accuracy };
  const accuracy = e.phase === 'refining' ? shownAccuracy(prev) : null;
  return { state: 'running', done: e.done, total: e.total, phase: e.phase, ...(accuracy && { accuracy }) };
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
  const shown = shownAccuracy(item.analysis);
  const accuracy = shown && { me: shown[myColor], opponent: shown[oppColor] };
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
    refining: refiningPercent(item.analysis),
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

/**
 * The eval as it fits on the 22px bar: no sign (the side shows who's ahead), one decimal under
 * 10 pawns, whole pawns above: "0.3", "12", "M4", "1-0".
 */
export function evalBarText(ev: PositionEval | undefined): string {
  if (!ev) return '';
  if (ev.terminal) return evalText(ev);
  const best = ev.lines[0];
  if (!best) return '';
  if ('mate' in best.score) return `M${Math.abs(best.score.mate)}`;
  const p = Math.abs(best.score.cp) / 100;
  return p < 9.95 ? p.toFixed(1) : String(Math.min(99, Math.round(p)));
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

/**
 * SVG path for White's area: from the bottom edge, along a smooth eval line, back to the bottom.
 * The curve passes through every point and never goes beyond its neighbors (monotone cubic), so it
 * can't show a swing that didn't happen.
 */
export function graphAreaPath(points: GraphPoint[], height: number): string {
  if (points.length === 0) return '';
  const f = (n: number) => n.toFixed(1);
  const slope = (i: number) => (points[i + 1]!.y - points[i]!.y) / (points[i + 1]!.x - points[i]!.x);
  const tangents = points.map((_, i) => {
    if (i === 0 || i === points.length - 1) return 0;
    const [before, after] = [slope(i - 1), slope(i)];
    // Flat at peaks and dips; the harmonic mean elsewhere stays within what's safe for monotone curves.
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  });
  let line = `L${f(points[0]!.x)},${f(points[0]!.y)}`;
  for (let i = 1; i < points.length; i++) {
    const [p, q] = [points[i - 1]!, points[i]!];
    const dx = (q.x - p.x) / 3;
    line += ` C${f(p.x + dx)},${f(p.y + dx * tangents[i - 1]!)} ${f(q.x - dx)},${f(q.y - dx * tangents[i]!)} ${f(q.x)},${f(q.y)}`;
  }
  return `M${f(points[0]!.x)},${height} ${line} L${f(points.at(-1)!.x)},${height} Z`;
}

/** The ply nearest to x on the graph. */
export function plyAtX(x: number, width: number, total: number): number {
  return Math.max(0, Math.min(total, Math.round((x / width) * total)));
}

const TURNING_POINTS = new Set<Label>(['brilliant', 'great', 'miss', 'mistake', 'blunder']);

/** Moves worth stopping at: the ones marked on the graph. */
export function isTurningPoint(m: LabeledMove): boolean {
  return TURNING_POINTS.has(m.label);
}

/** The nearest turning point after (`1`) or before (`-1`) `ply`, or null. `moves` are in game order. */
export function turningPointFrom(moves: LabeledMove[], ply: number, direction: 1 | -1): number | null {
  const plies = moves.filter(isTurningPoint).map((m) => m.ply);
  return (direction === 1 ? plies.find((p) => p > ply) : plies.filter((p) => p < ply).at(-1)) ?? null;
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

/**
 * Numbered text for moves from the starting position ("1. e4 c5 2. Nf3"). Same result as `lineText`,
 * without playing the moves on a board: the openings page shows hundreds of lines.
 */
export function numberedMoves(sans: string[]): string {
  return sans.map((san, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${san}` : san)).join(' ');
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

// ---------- Players ----------

/** Review link; `as` opens it from that player's side (for someone else's games). */
export function gameHref(id: string, as: string | null = null): string {
  return `/game/${encodeURIComponent(id)}${as ? `?as=${encodeURIComponent(as)}` : ''}`;
}

export function playerHref(username: string): string {
  return `/player/${encodeURIComponent(username)}`;
}

/** "3W 1D 2L" */
export function recordText(s: Pick<OpponentStat, 'wins' | 'draws' | 'losses'>): string {
  return `${s.wins}W ${s.draws}D ${s.losses}L`;
}

/** Puts `username` first in a recent-searches list: no duplicates (any case), at most `max`. */
export function addRecentSearch(list: string[], username: string, max = 8): string[] {
  const u = username.trim();
  return [u, ...list.filter((x) => x.toLowerCase() !== u.toLowerCase())].slice(0, max);
}

/** Drops `username` (any case) from a recent-searches list. */
export function removeRecentSearch(list: string[], username: string): string[] {
  return list.filter((x) => x.toLowerCase() !== username.toLowerCase());
}

/** Usernames from several sources (in priority order) that start with `query`, no duplicates. */
export function searchSuggestions(query: string, sources: string[][], max = 8): string[] {
  const q = query.trim().toLowerCase();
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of sources)
    for (const name of list) {
      const key = name.toLowerCase();
      if (seen.has(key) || !key.startsWith(q)) continue;
      seen.add(key);
      out.push(name);
    }
  return out.slice(0, max);
}

/** Which of the followed players a feed game is about (the first who played in it), or White if none. */
export function feedPlayer(summary: GameSummary, followed: string[]): string {
  for (const f of followed) if (colorOf(summary, f)) return f;
  return summary.white.username;
}

const RATING_ORDER = ['rapid', 'blitz', 'bullet', 'daily'] as const;

/** Ratings that exist, in a fixed order. */
export function profileRatings(p: PlayerProfile): { timeClass: string; rating: number }[] {
  return RATING_ORDER.flatMap((tc) => (p.ratings[tc] !== undefined ? [{ timeClass: tc, rating: p.ratings[tc]! }] : []));
}

/** "Joined Mar 2019" */
export function joinedText(ms: number | undefined): string {
  if (!ms) return '';
  return `Joined ${new Date(ms).toLocaleString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })}`;
}

// ---------- Board arrows ----------

/** True for a knight-shaped jump (one square one way, two the other). */
export function isKnightJump(from: string, to: string): boolean {
  const dx = Math.abs(from.charCodeAt(0) - to.charCodeAt(0));
  const dy = Math.abs(Number(from[1]) - Number(to[1]));
  return (dx === 1 && dy === 2) || (dx === 2 && dy === 1);
}

/** Center of a square in board units (0..8, top-left origin) as seen from `orientation`. */
export function squareCenter(square: string, orientation: Color): [number, number] {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  return orientation === 'white' ? [file + 0.5, 7.5 - rank] : [7.5 - file, rank + 0.5];
}

/**
 * The L of a knight arrow: the two-square leg first, then the one-square leg, like chess.com.
 * Returns [start, corner, tip] in board units.
 */
export type Point = [number, number];

export function knightArrowPoints(from: string, to: string, orientation: Color): [Point, Point, Point] {
  const [fx, fy] = squareCenter(from, orientation);
  const [tx, ty] = squareCenter(to, orientation);
  const corner: Point = Math.abs(tx - fx) === 2 ? [tx, fy] : [fx, ty];
  return [[fx, fy], corner, [tx, ty]];
}

// ---------- Puzzles ----------

const pct = (a: number, b: number) => `${Math.round((100 * a) / b)}%`;

/** "2 of 3 rated solved (67%) · Climb: 31 of 34". Climb puzzles count here but never change the rating. */
export function puzzleRecordText(p: Pick<PuzzleProfile, 'attempts' | 'solved' | 'rushAttempts' | 'rushSolved'>): string {
  const parts: string[] = [];
  parts.push(p.attempts ? `${p.solved} of ${p.attempts} rated solved (${pct(p.solved, p.attempts)})` : 'No rated puzzles yet');
  if (p.rushAttempts) parts.push(`Climb: ${p.rushSolved} of ${p.rushAttempts}`);
  return parts.join(' · ');
}

// ---------- Explore move table ----------

export interface LineCell {
  san: string;
  /** Cursor value that shows the position after this move. */
  cursor: number;
}

export interface LineRow {
  number: number;
  white?: LineCell;
  black?: LineCell;
}

/** A line as numbered rows (like the review's move list). A line starting with Black gets an empty White cell. */
export function lineRows(line: PlayedMove[]): LineRow[] {
  const rows: LineRow[] = [];
  line.forEach((m, i) => {
    const [, turn, , , , full] = m.fenBefore.split(' ');
    const number = Number(full);
    const cell = { san: m.san, cursor: i + 1 };
    if (turn === 'w') rows.push({ number, white: cell });
    else {
      const last = rows.at(-1);
      if (last && last.number === number && !last.black) last.black = cell;
      else rows.push({ number, black: cell });
    }
  });
  return rows;
}

/** True if `line` begins with these SAN moves (e.g. the opening it was loaded from). */
export function lineStartsWith(line: PlayedMove[], sans: string[]): boolean {
  return sans.length > 0 && line.length >= sans.length && sans.every((san, i) => line[i]!.san === san);
}

/**
 * How many moves of a line to keep when adding the masters' main line: all of them, wherever the
 * board is, so an opening opened at its start isn't replaced. Only an earlier main line (from move
 * `mainFrom` on) gives way.
 */
export function mainLineStart(length: number, cursor: number, mainFrom: number | null): number {
  return Math.max(cursor, mainFrom ?? length);
}

// ---------- Explorer ----------

/** "627k", "1.4M", "312". */
export function formatGames(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

/** White / draw / black shares in whole percent, summing to 100 (largest-remainder rounding). */
export function resultShares(r: { white: number; draws: number; black: number }): [number, number, number] {
  const total = r.white + r.draws + r.black;
  if (total === 0) return [0, 0, 0];
  const raw = [r.white, r.draws, r.black].map((x) => (100 * x) / total);
  const floor = raw.map(Math.floor);
  let left = 100 - floor.reduce((a, b) => a + b, 0);
  const order = raw.map((x, i) => [x - floor[i]!, i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) if (left-- > 0) floor[i]!++;
  return floor as [number, number, number];
}

// ---------- Avatars ----------

const AVATAR_COLORS = ['#5b8a3c', '#3c6e8a', '#8a5b3c', '#6e3c8a', '#8a3c5b', '#3c8a7a', '#8a7a3c', '#4a5a8a'];

/** A stable color for a name (same name, same color, any case). */
export function avatarColor(name: string): string {
  let h = 0;
  for (const ch of name.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length]!;
}

/** The first letter or digit, uppercased ("?" if none). */
export function avatarInitial(name: string): string {
  return name.match(/[A-Za-z0-9]/)?.[0]?.toUpperCase() ?? '?';
}

/** "You beat kelly", "hikaru lost to magnus", "You drew with kelly". */
export function resultHeadline(who: string, outcome: Outcome, opponent: string): string {
  const verb = { win: 'beat', loss: 'lost to', draw: 'drew with' }[outcome];
  return `${who} ${verb} ${opponent}`;
}

/** Result words for a player's outcome. */
export const OUTCOME_TEXT = { win: 'Win', loss: 'Loss', draw: 'Draw' } as const;

/**
 * One player's accuracy for a list row: ours once analyzed, else chess.com's (when the game was
 * reviewed there), else the analysis status ("queued", "analyzing 40%").
 */
export function playerAccuracy(item: GameListItem, color: Color): { text: string; source: 'ours' | 'chesscom' | 'status' } {
  const ours = shownAccuracy(item.analysis);
  if (ours) return { text: formatAccuracy(ours[color]), source: 'ours' };
  if (item.summary.sourceAccuracy) return { text: formatAccuracy(item.summary.sourceAccuracy[color]), source: 'chesscom' };
  return { text: statusText(item.analysis), source: 'status' };
}

// ---------- Account ----------

/** "just now", "5 min ago", else "today 3:04 PM" / "yesterday …" / a date. */
export function agoText(t: number, now: number): string {
  const s = Math.max(0, now - t) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  return formatWhen(t, now).replace(/^Today/, 'today').replace(/^Yesterday/, 'yesterday');
}

/** "Synced 2 min ago · 3 changes waiting", "Syncing…", the error, or "Signed out: sign in again". */
export function syncStatusText(s: SyncStatus, now: number): string {
  switch (s.state) {
    case 'off':
      return 'Not syncing.';
    case 'signed-out':
      return 'This computer was signed out of the account. Sign in again to keep syncing.';
    case 'syncing':
      return 'Syncing…';
    case 'idle':
    case 'error': {
      const when = s.lastSyncedAt ? `Synced ${agoText(s.lastSyncedAt, now)}` : 'Not synced yet';
      const waiting = s.pending ? ` · ${s.pending} change${s.pending === 1 ? '' : 's'} waiting` : '';
      return s.state === 'error' ? `${s.message} ${when}${waiting}.` : `${when}${waiting}.`;
    }
  }
}

/** "12 puzzles, 3 saved lines and 2 follows" */
export function guestDataText(g: GuestData): string {
  const parts = [
    g.puzzles && `${g.puzzles} puzzle${g.puzzles === 1 ? '' : 's'}`,
    g.rushRuns && `${g.rushRuns} Climb run${g.rushRuns === 1 ? '' : 's'}`,
    g.saved && `${g.saved} saved item${g.saved === 1 ? '' : 's'}`,
    g.follows && `${g.follows} follow${g.follows === 1 ? '' : 's'}`,
  ].filter(Boolean) as string[];
  return parts.length <= 1 ? (parts[0] ?? 'nothing') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

/** Tooltip for an opening name: the full name, with its ECO code (an Encyclopaedia of Chess Openings index) for reference. */
export function openingTitle(opening: { eco: string; name: string }): string {
  return opening.eco ? `${opening.name} · ECO ${opening.eco}` : opening.name;
}

/** Text for the review's progress bar: the quick pass, then the full analysis refining it. */
export function progressText(p: { done: number; total: number; phase?: 'quick' | 'full' | 'refining' }): string {
  const count = `${p.done}/${p.total || '…'}`;
  return p.phase === 'refining' ? `Quick review shown · refining ${count}` : `Analyzing ${count}`;
}
