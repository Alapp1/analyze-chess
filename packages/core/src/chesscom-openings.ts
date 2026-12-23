// chess.com's own opening names, read from the ECOUrl header of its game PGNs, e.g.
// https://www.chess.com/openings/Caro-Kann-Defense-Exchange-Variation-3...cxd5-4.Nf3
//   → "Caro-Kann Defense: Exchange Variation, 3...cxd5 4.Nf3"
//
// chess.com doesn't publish its opening database; its deeper names are a named variation plus the
// moves played after it, which is what the URL spells out. The slug loses apostrophes, accents
// and the difference between hyphens and spaces, so those are restored from the Lichess names.

import type { Opening } from './openings.ts';

export interface ChessComOpening extends Opening {
  /** The moves in the name's suffix, with their ply (1 = White's first move), for checking against the game. */
  moves: { ply: number; san: string }[];
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

const FAMILY_ENDS = new Set(['defense', 'opening', 'game', 'attack', 'gambit', 'system']);
/** Words that end a variation name, so a comma goes after them when more name follows. */
const PART_ENDS = new Set(['variation', 'line', 'attack', 'gambit', 'defense', 'system', 'opening', 'game', 'countergambit']);
const NO_COMMA_BEFORE = new Set(['accepted', 'declined', 'deferred', 'refused', 'with']);
const POSSESSED = new Set(['defense', 'opening', 'gambit', 'attack', 'variation', 'countergambit', 'system']);
const COUNTS = new Set(['two', 'three', 'four', 'double']);
const PLURALS = new Set(['knights', 'pawns', 'bishops', 'rooks', 'queens', 'kings']);
const NUMBERED_MOVE = /^(\d+)(\.\.\.|\.)([A-Za-z].*)$/;

export type ChessComNamer = (ecoUrl: string | undefined, eco?: string) => ChessComOpening | null;

/** Builds a reader for chess.com opening URLs, using `names` (the Lichess opening names) to restore spelling. */
export function createChessComNamer(names: string[]): ChessComNamer {
  const hyphenated = new Map<string, string>(); // "caro kann" → "Caro-Kann"
  const withApostrophe = new Map<string, string>(); // "queens" → "Queen's"
  const bare = new Set<string>();
  const accented = new Map<string, string>(); // "reti" -> "Réti"
  const families = new Map<string, string>(); // "caro kann defense" → "Caro-Kann Defense"
  for (const name of names) {
    const family = name.split(':')[0]!.trim();
    families.set(fold(family).replace(/['’]/g, '').replace(/-/g, ' '), family);
    for (const w of name.split(/[\s:,]+/)) {
      if (!w) continue;
      if (w.includes('-')) hyphenated.set(fold(w).replace(/['’]/g, '').replace(/-/g, ' '), w);
      if (/['’]/.test(w)) withApostrophe.set(fold(w).replace(/['’]/g, ''), w);
      else bare.add(fold(w));
      if (fold(w) !== w.toLowerCase() && !w.includes('-')) accented.set(fold(w), w);
    }
  }
  for (const w of bare) withApostrophe.delete(w);
  const maxHyphenParts = Math.max(2, ...[...hyphenated.keys()].map((k) => k.split(' ').length));

  return (ecoUrl, eco = '') => {
    if (!ecoUrl) return null;
    let slug: string;
    try {
      slug = decodeURIComponent(ecoUrl.split('?')[0]!.split('/').filter(Boolean).pop() ?? '');
    } catch {
      return null;
    }
    if (!slug || /^undefined$/i.test(slug)) return null;
    // "e4...3.Nf3": an ellipsis before a White move number marks skipped moves, not a Black move.
    const tokens = mergeCastling(
      slug
        .replace(/\.\.\.(?=\d+\.(?!\.))/g, '-…-')
        .split('-')
        .filter(Boolean),
    );
    const firstMove = tokens.findIndex((t) => NUMBERED_MOVE.test(t));
    let nameTokens = firstMove < 0 ? tokens : tokens.slice(0, firstMove);
    const moveTokens = firstMove < 0 ? [] : tokens.slice(firstMove);
    const skipped = nameTokens[nameTokens.length - 1] === '…';
    if (skipped) nameTokens = nameTokens.slice(0, -1);
    if (nameTokens.length === 0) return null;

    // Words: rejoin hyphenated names, restore apostrophes, and "1 e4" → "1.e4".
    const words: string[] = [];
    for (let i = 0; i < nameTokens.length; ) {
      let joined = 0;
      for (let n = Math.min(maxHyphenParts, nameTokens.length - i); n >= 2 && !joined; n--) {
        const known = hyphenated.get(fold(nameTokens.slice(i, i + n).join(' ')));
        if (known) {
          words.push(known);
          joined = n;
        }
      }
      if (joined) {
        i += joined;
        continue;
      }
      const t = nameTokens[i]!;
      const next = nameTokens[i + 1];
      if (/^\d+$/.test(t) && next && /^[NBRQK]?[a-h]?[1-8]?x?[a-h][1-8]/.test(next)) {
        words.push(`${t}.${next}`);
        i += 2;
        continue;
      }
      // "Alekhines Defense" → "Alekhine's Defense" (but not "Four Knights Game").
      const prev = nameTokens[i - 1]?.toLowerCase();
      const possessive =
        /s$/i.test(t) && next && POSSESSED.has(next.toLowerCase()) && !COUNTS.has(prev ?? '') && !PLURALS.has(t.toLowerCase()) && bare.has(fold(t.slice(0, -1)));
      words.push(withApostrophe.get(fold(t)) ?? accented.get(fold(t)) ?? (possessive ? `${t.slice(0, -1)}'s` : t));
      i++;
    }

    // Family: the longest known Lichess family at the start, else up to the first Defense/Opening/….
    let familyLen = 0;
    for (let n = words.length; n >= 1 && !familyLen; n--) {
      if (families.has(fold(words.slice(0, n).join(' ')).replace(/['’]/g, '').replace(/-/g, ' '))) familyLen = n;
    }
    if (!familyLen) {
      const end = words.findIndex((w) => FAMILY_ENDS.has(w.toLowerCase()));
      familyLen = end < 0 ? words.length : end + 1;
    }
    // chess.com says "Ruy Lopez Opening" and "Queen's Pawn Opening" where Lichess drops the last word.
    if (familyLen < words.length && FAMILY_ENDS.has(words[familyLen]!.toLowerCase()) && !FAMILY_ENDS.has(words[familyLen - 1]!.toLowerCase())) familyLen++;
    // "Modern Defense with 1.e4" keeps its qualifier in the family.
    if (words[familyLen]?.toLowerCase() === 'with') familyLen = Math.min(words.length, familyLen + 2);
    const family = words.slice(0, familyLen).join(' ');
    const rest = words.slice(familyLen);
    const variation = rest
      .map((w, i) => (i < rest.length - 1 && PART_ENDS.has(w.toLowerCase()) && !NO_COMMA_BEFORE.has(rest[i + 1]!.toLowerCase()) ? `${w},` : w))
      .join(' ');

    // Moves, with plies: "4.Nf3" is ply 7, "3...cxd5" ply 6, a bare move follows the one before.
    const moves: { ply: number; san: string }[] = [];
    const text: string[] = [];
    let ply = 0;
    for (const t of moveTokens) {
      if (t === '…') {
        text.push('…');
        continue;
      }
      const m = NUMBERED_MOVE.exec(t);
      if (m) {
        ply = Number(m[1]) * 2 - (m[2] === '.' ? 1 : 0);
        moves.push({ ply, san: m[3]! });
      } else {
        ply++;
        moves.push({ ply, san: t });
      }
      text.push(t);
    }
    const movesText = (skipped ? '… ' : '') + text.join(' ').replace(/… /g, '…');

    let name = family;
    if (variation) name += `: ${variation}`;
    if (movesText.trim()) name += `${variation ? ',' : ':'} ${movesText.trim()}`;
    return { eco, name, moves };
  };
}

/** Slugs spell castling with hyphens ("6.O-O-O-O" is 6.O-O O-O): rejoin runs of "O". */
function mergeCastling(tokens: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < tokens.length; ) {
    const m = /^(\d+\.(?:\.\.)?)?O$/.exec(tokens[i]!);
    if (!m) {
      out.push(tokens[i++]!);
      continue;
    }
    let run = 1;
    while (tokens[i + run] === 'O') run++;
    // 2 → O-O, 3 → O-O-O, 4 → O-O O-O, 5 → O-O-O O-O, 6 → O-O-O O-O-O.
    const sizes = run === 1 ? [1] : run === 2 ? [2] : run === 3 ? [3] : run === 4 ? [2, 2] : run === 5 ? [3, 2] : [3, 3];
    sizes.forEach((n, k) => out.push(`${k === 0 ? (m[1] ?? '') : ''}${Array(n).fill('O').join('-')}`));
    if (run > 6) out.push(...Array(run - 6).fill('O'));
    i += run;
  }
  return out;
}

/**
 * The ply the chess.com name describes in a game with these SAN moves: the last move of its suffix
 * when the suffix matches the game, else null (the name alone doesn't say how deep it is).
 */
export function chessComOpeningPly(opening: ChessComOpening, sans: string[]): number | null {
  if (opening.moves.length === 0) return null;
  for (const m of opening.moves) if (sans[m.ply - 1] !== m.san) return null;
  return opening.moves[opening.moves.length - 1]!.ply;
}
