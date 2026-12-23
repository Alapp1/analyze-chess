import { filterGames, splitOpeningName, type Color, type GameFilter, type GameListItem, type Outcome } from '@app/core';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, navigate } from '../router.tsx';
import { formatAccuracy, gameHref, gameRow, openingTitle, OUTCOME_TEXT } from '../viewmodel.ts';
import { ColorTag } from './ColorTag.tsx';
import { Refining } from './Refining.tsx';

export const TIME_CLASSES = ['bullet', 'blitz', 'rapid', 'daily'];

/**
 * Games from one player's point of view (`username`), with filters. `own` is false for someone
 * else's games: links then open the review from their side.
 */
export function GameTable({
  items,
  username,
  own = true,
  filters = true,
  emptyText,
  isNew,
  timeClass,
  toolbar,
}: {
  items: GameListItem[];
  username: string;
  own?: boolean;
  filters?: boolean;
  emptyText?: string;
  isNew?: (item: GameListItem) => boolean;
  /** Start filtered to this time class (e.g. after clicking a rating); changing it re-applies the filter. */
  timeClass?: string | null;
  /** Extra controls at the end of the filter row. */
  toolbar?: ReactNode;
}) {
  const [filter, setFilter] = useState<GameFilter>(() => (timeClass ? { timeClasses: [timeClass] } : {}));
  useEffect(() => {
    setFilter((f) => ({ ...f, timeClasses: timeClass ? [timeClass] : [] }));
  }, [timeClass]);
  const shown = useMemo(() => filterGames(items, username, filter), [items, username, filter]);
  const toggleTimeClass = (tc: string) => {
    const cur = filter.timeClasses ?? [];
    setFilter({ ...filter, timeClasses: cur.includes(tc) ? cur.filter((x) => x !== tc) : [...cur, tc] });
  };
  const filtered = !!(filter.timeClasses?.length || filter.color || filter.outcome);
  const now = Date.now();

  return (
    <>
      {filters && (
        <div className="filters">
          {TIME_CLASSES.map((tc) => (
            <button key={tc} className={`chip ${filter.timeClasses?.includes(tc) ? 'on' : ''}`} onClick={() => toggleTimeClass(tc)}>
              {tc}
            </button>
          ))}
          <span className="sep" />
          <select value={filter.color ?? ''} onChange={(e) => setFilter({ ...filter, color: (e.target.value || undefined) as Color | undefined })} aria-label="Color">
            <option value="">Any color</option>
            <option value="white">As White</option>
            <option value="black">As Black</option>
          </select>
          <select value={filter.outcome ?? ''} onChange={(e) => setFilter({ ...filter, outcome: (e.target.value || undefined) as Outcome | undefined })} aria-label="Result">
            <option value="">Any result</option>
            <option value="win">Wins</option>
            <option value="loss">Losses</option>
            <option value="draw">Draws</option>
          </select>
          {filtered && (
            <button className="link" onClick={() => setFilter({})}>
              Clear
            </button>
          )}
          {toolbar && <span className="spacer" />}
          {toolbar}
        </div>
      )}

      {shown.length === 0 && <p className="muted">{filtered ? 'No games match these filters.' : (emptyText ?? `No games found for ${username}.`)}</p>}

      {shown.length > 0 && (
        <table className="games">
          <thead>
            <tr>
              <th>When</th>
              <th className="wide-only">Type</th>
              <th className="wide-only" title={own ? 'Your color' : `${username}'s color`}>Color</th>
              <th>Opponent</th>
              <th>Result</th>
              <th className="wide-only">Opening</th>
              <th className="num" title={`Our accuracy: ${own ? 'you' : username} / opponent`}>
                Accuracy
              </th>
              <th className="num wide-only roomy-only" title="chess.com's accuracy, if the game was reviewed there">
                chess.com
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((item) => {
              const r = gameRow(item, username, now);
              const href = gameHref(r.id, own ? null : username);
              return (
                <tr key={r.id} onClick={() => navigate(href)}>
                  <td className="nowrap">
                    <Link to={href}>{r.when}</Link>
                    {isNew?.(item) && <span className="badge-new">new</span>}
                  </td>
                  <td className="muted wide-only">{r.timeClass}</td>
                  <td className="wide-only">
                    <ColorTag color={r.myColor} />
                  </td>
                  <td className="name-cell" title={r.opponent.name}>
                    {r.opponent.name} <span className="muted">{r.opponent.rating}</span>
                  </td>
                  <td className={`outcome ${r.outcome}`}>{OUTCOME_TEXT[r.outcome]}</td>
                  <td className="opening-cell muted wide-only" title={item.opening ? openingTitle(item.opening) : ''}>
                    {item.opening ? splitOpeningName(item.opening.name).family : ''}
                  </td>
                  <td className="num">
                    {r.accuracy ? (
                      <Refining percent={r.refining}>
                        <strong>{formatAccuracy(r.accuracy.me)}</strong> <span className="muted">/ {formatAccuracy(r.accuracy.opponent)}</span>
                      </Refining>
                    ) : (
                      <span className="muted">{r.status}</span>
                    )}
                  </td>
                  <td className="num muted wide-only roomy-only">
                    {r.chesscomAccuracy ? `${formatAccuracy(r.chesscomAccuracy.me)} / ${formatAccuracy(r.chesscomAccuracy.opponent)}` : ''}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </>
  );
}
