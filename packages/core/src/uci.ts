import type { Color, PvLine, Score } from './ports.ts';
import { toWhitePov } from './winprob.ts';

export interface UciInfo {
  multipv: number;
  line: PvLine;
  /** Nodes searched so far, when the engine reported it. */
  nodes?: number;
}

/**
 * Parses a UCI `info` line that carries a scored PV. Returns null for anything else,
 * including bound-only scores (lowerbound/upperbound), which are not final.
 * The score is converted to White's point of view.
 */
export function parseInfoLine(line: string, sideToMove: Color): UciInfo | null {
  if (!line.startsWith('info ')) return null;
  const t = line.split(/\s+/);
  let depth: number | undefined;
  let multipv = 1;
  let score: Score | undefined;
  let pv: string[] | undefined;
  let nodes: number | undefined;
  for (let i = 1; i < t.length; i++) {
    switch (t[i]) {
      case 'depth':
        depth = Number(t[++i]);
        break;
      case 'multipv':
        multipv = Number(t[++i]);
        break;
      case 'nodes':
        nodes = Number(t[++i]);
        break;
      case 'score': {
        const kind = t[++i];
        const value = Number(t[++i]);
        if (t[i + 1] === 'lowerbound' || t[i + 1] === 'upperbound') return null;
        if (kind === 'cp') score = { cp: value };
        else if (kind === 'mate') score = { mate: value };
        break;
      }
      case 'pv':
        pv = t.slice(i + 1);
        i = t.length;
        break;
    }
  }
  if (depth === undefined || !score || !pv || pv.length === 0) return null;
  return { multipv, line: { moves: pv, score: toWhitePov(score, sideToMove), depth }, ...(nodes !== undefined && { nodes }) };
}

/** Collects the latest line per multipv index while a search runs. */
export class PvCollector {
  private byIndex = new Map<number, PvLine>();
  /** Nodes searched, from the latest info line that said. */
  nodes = 0;
  constructor(private sideToMove: Color) {}

  /** Returns true if the line updated the collected lines. */
  push(rawLine: string): boolean {
    const info = parseInfoLine(rawLine, this.sideToMove);
    if (!info) return false;
    this.byIndex.set(info.multipv, info.line);
    if (info.nodes !== undefined) this.nodes = info.nodes;
    return true;
  }

  lines(): PvLine[] {
    return [...this.byIndex.entries()].sort((a, b) => a[0] - b[0]).map(([, l]) => l);
  }
}
