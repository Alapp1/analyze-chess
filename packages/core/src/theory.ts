// Opening theory: every named line from the Lichess chess-openings dataset with its full moves,
// plus an index of which theory moves continue from each book position (so transpositions count).
// Built by `bun run build-book` alongside the opening book; positions are indexes into the book's
// entries, with -1 for the starting position.

import { epdKey, INITIAL_FEN } from './fen.ts';
import type { OpeningEntry } from './openings.ts';

/** A named line: ECO code, full name, and SAN moves from the starting position. */
export type OpeningLineData = [eco: string, name: string, sans: string];

/** A theory move: from position, to position, the move, how many named lines use it, and the line that labels it (the most general name through it). */
export type TheoryEdge = [from: number, to: number, uci: string, san: string, lines: number, label: number];

export interface OpeningTheoryData {
  /** Number of book entries the indexes refer to (a mismatch means the files are out of sync). */
  positions: number;
  lines: OpeningLineData[];
  edges: TheoryEdge[];
}

export const EMPTY_THEORY: OpeningTheoryData = { positions: 0, lines: [], edges: [] };

export interface TheoryMove {
  uci: string;
  san: string;
  /** Named lines that continue with this move (a rough measure of how main-line it is). */
  lines: number;
  /** What the move leads to: the position's own name, or else the most general named line through it. */
  eco: string;
  name: string;
}

export interface OpeningTheory {
  /** Theory moves from this position, most-used first. Empty when out of book. */
  next(fen: string): TheoryMove[];
  lines: OpeningLineData[];
}

export function createOpeningTheory(entries: OpeningEntry[], data: OpeningTheoryData): OpeningTheory {
  if (data.positions !== entries.length) return { next: () => [], lines: data.lines };
  const index = new Map<string, number>();
  entries.forEach((e, i) => index.set(e[0], i));
  const initial = epdKey(INITIAL_FEN);
  const from = new Map<number, TheoryEdge[]>();
  for (const e of data.edges) {
    const list = from.get(e[0]);
    if (list) list.push(e);
    else from.set(e[0], [e]);
  }
  for (const list of from.values()) list.sort((a, b) => b[4] - a[4] || a[3].localeCompare(b[3]));
  return {
    lines: data.lines,
    next(fen) {
      const epd = epdKey(fen);
      const i = epd === initial ? -1 : index.get(epd);
      if (i === undefined) return [];
      return (from.get(i) ?? []).map(([, to, uci, san, lines, label]) => {
        // Named after where it lands when that position has a name, else after its shortest line.
        const target = entries[to];
        const [eco, name] = target && target.length === 3 ? [target[1], target[2]] : (data.lines[label] ?? ['', '']);
        return { uci, san, lines, eco, name };
      });
    },
  };
}

// ---------- Browsing by name ----------

export interface OpeningTreeNode {
  /** This level's part of the name, e.g. "Najdorf Variation". */
  label: string;
  /** Full name up to here, e.g. "Sicilian Defense: Najdorf Variation". */
  name: string;
  /** Lines named exactly this (several when move orders differ), shortest first. */
  lines: number[];
  children: OpeningTreeNode[];
  /** Lines at or below this node. */
  total: number;
}

/** "Sicilian Defense: Najdorf Variation, English Attack" → ["Sicilian Defense", "Najdorf Variation", "English Attack"]. */
export function openingNamePath(name: string): string[] {
  const [family, rest] = name.split(/:\s*/, 2);
  return [family!.trim(), ...(rest ? rest.split(/,\s*/).map((s) => s.trim()).filter(Boolean) : [])];
}

/** Groups lines by name into family → variation → sub-variation. Bigger branches first. */
export function buildOpeningTree(lines: OpeningLineData[]): OpeningTreeNode[] {
  const root: OpeningTreeNode = { label: '', name: '', lines: [], children: [], total: 0 };
  lines.forEach(([, name], i) => {
    let node = root;
    const path = openingNamePath(name);
    path.forEach((label, depth) => {
      let child = node.children.find((c) => c.label === label);
      if (!child) {
        const full = depth === 0 ? label : `${path[0]}: ${path.slice(1, depth + 1).join(', ')}`;
        child = { label, name: full, lines: [], children: [], total: 0 };
        node.children.push(child);
      }
      child.total++;
      node = child;
    });
    node.lines.push(i);
  });
  const plies = (i: number) => lines[i]![2].split(' ').length;
  const sort = (n: OpeningTreeNode) => {
    n.lines.sort((a, b) => plies(a) - plies(b));
    n.children.sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
    n.children.forEach(sort);
  };
  sort(root);
  return root.children;
}

/** Lowercase, no accents, apostrophes or punctuation; hyphens are spaces; British "defence" reads as "defense". */
export function foldOpeningText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]/g, '')
    .toLowerCase()
    .replace(/[-–—_/:,.()]+/g, ' ')
    .replace(/\bdefence\b/g, 'defense')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Common short names and nicknames, expanded before searching. */
const ALIASES: Record<string, string> = {
  qgd: 'queens gambit declined',
  qga: 'queens gambit accepted',
  qg: 'queens gambit',
  kid: 'kings indian defense',
  kia: 'kings indian attack',
  qid: 'queens indian defense',
  nid: 'nimzo indian defense',
  spanish: 'ruy lopez',
  petroff: 'petrovs',
  bdg: 'blackmar diemer gambit',
  carokann: 'caro kann',
};

const SAN = /^(?:[NBRQK]?[a-h]?[1-8]?x?[a-h][1-8](?:=[NBRQ])?|O-O(?:-O)?)[+#]?$/;

/** The query as moves ("1.e4 c5 2.Nf3" → ["e4", "c5", "Nf3"]), or null when it isn't one. */
function queryMoves(query: string): string[] | null {
  const tokens = query
    .replace(/\d+\.(\.\.)?/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0 || !tokens.every((t) => SAN.test(t) && !/^[a-h]$/.test(t))) return null;
  return tokens.map((t) => t.replace(/[+#]$/, ''));
}

/** Whether `a` and `b` differ by at most one edit (insert, delete, substitute, or swap of neighbours). */
function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true;
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  }
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/**
 * Lines matching `query`, best first, one per name (the shortest move order). A query is either moves
 * ("e4 c5 Nf3", lines that start that way) or words: each must start a word of the name (accents,
 * apostrophes and hyphens ignored, "QGD"-style short names expanded), or match an ECO code like "B90".
 * Small typos are forgiven when nothing matches exactly. General names (fewer words) come first.
 */
export function searchOpeningLines(lines: OpeningLineData[], query: string, limit = 60): number[] {
  const moves = queryMoves(query.trim());
  const words = foldOpeningText(query)
    .split(' ')
    .filter(Boolean)
    .flatMap((w) => (ALIASES[w] ?? w).split(' '));
  if (words.length === 0) return [];
  const folded = lines.map(([, name]) => foldOpeningText(name).split(' '));
  const isEco = (w: string) => /^[a-e]\d{0,2}$/.test(w);

  const match = (fuzzy: boolean) => {
    const hits: number[] = [];
    lines.forEach(([eco, , sans], i) => {
      if (moves) {
        const line = sans.split(' ');
        if (moves.length <= line.length && moves.every((m, k) => line[k] === m)) hits.push(i);
        return;
      }
      const nameWords = folded[i]!;
      const ok = words.every(
        (w) =>
          (isEco(w) && eco.toLowerCase().startsWith(w)) ||
          nameWords.some((nw) => nw.startsWith(w) || (fuzzy && w.length >= 4 && (withinOneEdit(w, nw) || withinOneEdit(w, nw.slice(0, w.length))))),
      );
      if (ok) hits.push(i);
    });
    return hits;
  };
  let hits = match(false);
  if (hits.length === 0 && !moves) hits = match(true);

  // Best first: the words read as a phrase within one part of the name ("Vienna Gambit"), then a
  // part that starts with the first word ("Dragon Variation" before "Hyperaccelerated Dragon"),
  // then general names (fewer words), then shorter lines.
  const nameWords = words.filter((w) => !isEco(w));
  const rank = (i: number): number => {
    if (moves || nameWords.length === 0) return 0;
    const parts = lines[i]![1].split(/[:,]/).map((p) => foldOpeningText(p).split(' ').filter(Boolean));
    const phraseAt = (part: string[], k: number) => nameWords.every((w, j) => part[k + j]?.startsWith(w));
    const phrase = parts.some((part) => part.some((_, k) => phraseAt(part, k)));
    const starts = parts.some((part) => part[0]?.startsWith(nameWords[0]!));
    return (phrase ? 0 : 2) + (starts ? 0 : 1);
  };
  const plies = (i: number) => lines[i]![2].split(' ').length;
  const ranks = new Map(hits.map((i) => [i, rank(i)]));
  hits.sort((a, b) => ranks.get(a)! - ranks.get(b)! || folded[a]!.length - folded[b]!.length || plies(a) - plies(b) || lines[a]![1].localeCompare(lines[b]![1]));
  const seen = new Set<string>();
  const out: number[] = [];
  for (const i of hits) {
    const name = lines[i]![1];
    if (seen.has(name)) continue;
    seen.add(name);
    out.push(i);
    if (out.length >= limit) break;
  }
  return out;
}
