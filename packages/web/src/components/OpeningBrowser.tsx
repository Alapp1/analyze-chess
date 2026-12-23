import { buildOpeningTree, POPULAR_OPENINGS, searchOpeningLines, type OpeningTheory, type OpeningTreeNode } from '@app/core';
import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { numberedMoves } from '../viewmodel.ts';
import { Icon } from './Icon.tsx';

/**
 * Every named line in the opening data, as one plain list: search it, start from a popular opening, or
 * open a family to see its variations in the same list. `isActive` marks what's on the board.
 * Memoized, because the page around it re-renders with every engine update: keep the callbacks stable.
 */
export const OpeningBrowser = memo(function OpeningBrowser({ theory, isActive, onLoad }: { theory: OpeningTheory; isActive: (sans: string[]) => boolean; onLoad: (sans: string[]) => void }) {
  const [query, setQuery] = useState('');
  /** The families and variations opened so far, outermost first. */
  const [path, setPath] = useState<OpeningTreeNode[]>([]);
  const top = useRef<HTMLDivElement>(null);
  const tree = useMemo(() => buildOpeningTree(theory.lines), [theory]);
  const results = useMemo(() => searchOpeningLines(theory.lines, query), [theory, query]);
  const node = path.at(-1);
  const main = node?.lines[0] === undefined ? '' : theory.lines[node.lines[0]]![2];

  // Every list starts at its top.
  useLayoutEffect(() => {
    top.current?.parentElement?.scrollTo(0, 0);
  }, [path]);

  const line = (key: string | number, name: string, sans: string) => {
    const s = sans.split(' ');
    return (
      <button key={key} className={`opening-row ${isActive(s) ? 'active' : ''}`} onClick={() => onLoad(s)}>
        <span className="opening-row-name">{name}</span>
        <span className="opening-row-moves">{numberedMoves(s)}</span>
      </button>
    );
  };

  /** A line, or a group that opens its own list (and puts its main line on the board). */
  const entry = (n: OpeningTreeNode) => {
    const moves = n.lines[0] === undefined ? null : theory.lines[n.lines[0]]![2];
    if (n.total === 1 && moves) return line(n.name, n.label, moves);
    return (
      <button
        key={n.name}
        className="opening-row group"
        onClick={() => {
          setPath([...path, n]);
          if (moves) onLoad(moves.split(' '));
        }}
      >
        <span className="opening-row-name">{n.label}</span>
        <span className="opening-row-moves">{n.total} lines</span>
        <Icon name="next" />
      </button>
    );
  };

  return (
    <div className="opening-browser" ref={top}>
      <input className="opening-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name or moves" aria-label="Search openings" />
      {query.trim() ? (
        <div className="opening-group">
          {results.length === 0 && <p className="muted small">No openings match.</p>}
          {results.map((i) => line(i, theory.lines[i]![1], theory.lines[i]![2]))}
        </div>
      ) : node ? (
        <div className="opening-group">
          <button className="opening-back" onClick={() => setPath(path.slice(0, -1))}>
            <Icon name="prev" /> {path.at(-2)?.label ?? 'All openings'}
          </button>
          <h2 className="opening-group-title">{node.label}</h2>
          {node.lines.map((i, n) => line(i, n === 0 ? 'Main line' : theory.lines[i]![2].startsWith(`${main} `) ? 'Main line, continued' : 'Another move order', theory.lines[i]![2]))}
          {node.children.map(entry)}
        </div>
      ) : (
        <>
          <div className="opening-group">
            <h2 className="opening-group-title">Popular</h2>
            {POPULAR_OPENINGS.flatMap((g) => g.openings).map((o) => line(o.name, o.name, o.moves))}
          </div>
          <div className="opening-group">
            <h2 className="opening-group-title">All openings</h2>
            {tree.map(entry)}
          </div>
        </>
      )}
    </div>
  );
});
