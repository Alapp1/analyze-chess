import { buildOpeningTree, INITIAL_FEN, playSan, POPULAR_OPENINGS, searchOpeningLines, type OpeningTheory, type OpeningTreeNode } from '@app/core';
import { useMemo, useState, type ReactNode } from 'react';
import { lineText } from '../viewmodel.ts';

/** Numbered move text for a SAN string ("1. e4 c5 2. Nf3 …"). */
function movesText(sans: string): string {
  try {
    return lineText(playSan(INITIAL_FEN, sans.split(' ')));
  } catch {
    return sans;
  }
}

/**
 * Every named line in the opening data: search by name, moves or ECO code, a few popular starting points,
 * and the full family → variation → sub-variation tree. `isActive` marks what's on the board.
 */
export function OpeningBrowser({ theory, isActive, onLoad }: { theory: OpeningTheory; isActive: (sans: string[]) => boolean; onLoad: (sans: string[]) => void }) {
  const [query, setQuery] = useState('');
  const tree = useMemo(() => buildOpeningTree(theory.lines), [theory]);
  const results = useMemo(() => searchOpeningLines(theory.lines, query), [theory, query]);

  const row = (key: string | number, name: string, sans: string, extraClass = '') => {
    const s = sans.split(' ');
    return (
      <button key={key} className={`opening-row ${extraClass} ${isActive(s) ? 'active' : ''}`} onClick={() => onLoad(s)} title={movesText(sans)}>
        <span className="opening-row-name">{name}</span>
        <span className="opening-row-moves">{movesText(sans)}</span>
      </button>
    );
  };

  return (
    <div className="opening-browser">
      <input className="opening-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${theory.lines.length.toLocaleString()} lines by name or moves, e.g. “najdorf english” or “e4 c5 Nf3”`} />
      {query.trim() ? (
        <div className="opening-group">
          {results.length === 0 && <p className="muted small">No openings match.</p>}
          {results.map((i) => row(i, theory.lines[i]![1], theory.lines[i]![2]))}
        </div>
      ) : (
        <>
          <div className="opening-group">
            <div className="opening-group-title">Popular</div>
            {POPULAR_OPENINGS.flatMap((g) => g.openings).map((o) => row(o.name, o.name, o.moves))}
          </div>
          <div className="opening-group">
            <div className="opening-group-title">All openings · {tree.length} families</div>
            {tree.map((n) => (
              <TreeNode key={n.label} node={n} depth={0} theory={theory} row={row} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function TreeNode({
  node,
  depth,
  theory,
  row,
}: {
  node: OpeningTreeNode;
  depth: number;
  theory: OpeningTheory;
  row: (key: string | number, name: string, sans: string, extraClass?: string) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const own = node.lines.map((i) => theory.lines[i]!);
  // A leaf with a single line is just that line.
  if (node.children.length === 0 && own.length === 1) {
    return <div style={{ paddingLeft: depth * 14 }}>{row(node.name, node.label, own[0]![2], 'leaf')}</div>;
  }
  return (
    <div style={{ paddingLeft: depth * 14 }}>
      <button className="tree-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className="caret">{open ? '▾' : '▸'}</span>
        <span className="tree-label">{node.label}</span>
        <span className="muted small">{node.total}</span>
      </button>
      {open && (
        <div className="tree-children">
          {own.map((l, i) => row(`${node.name}-${i}`, i === 0 ? 'Main line' : 'Other move order', l[2], 'leaf'))}
          {node.children.map((c) => (
            <TreeNode key={c.label} node={c} depth={1} theory={theory} row={row} />
          ))}
        </div>
      )}
    </div>
  );
}
