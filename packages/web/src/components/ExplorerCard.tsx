import { gamesOf, type ExplorerResult } from '@app/core';
import { formatGames, openingTitle, resultShares } from '../viewmodel.ts';

/** What masters played from this position (Lichess Masters database), plus the main-line button. */
export function ExplorerCard({
  result,
  error,
  loading,
  onPlay,
  onMainLine,
  mainLineBusy,
}: {
  result: ExplorerResult | null;
  error: string | null;
  loading: boolean;
  onPlay: (uci: string) => void;
  onMainLine: () => void;
  mainLineBusy: boolean;
}) {
  const total = result ? gamesOf(result) : 0;
  return (
    <div className="card explorer-card">
      <div className="explorer-head">
        <strong>Masters</strong>
        <span className="muted small">{result ? `${formatGames(total)} games` : loading ? 'loading…' : ''}</span>
        <span className="spacer" />
        <button onClick={onMainLine} disabled={mainLineBusy || !result || result.moves.length === 0} title="Continue these moves with the line masters play most (step through it with →)">
          {mainLineBusy ? 'Finding…' : 'Main line'}
        </button>
      </div>
      {error && <p className="muted small">{error}</p>}
      {result && result.moves.length === 0 && <p className="muted small">No master games from this position.</p>}
      {result && result.moves.length > 0 && (
        <table className="explorer-table">
          <tbody>
            {result.moves.map((m) => {
              const games = gamesOf(m);
              const [w, d, b] = resultShares(m);
              return (
                <tr key={m.uci} onClick={() => onPlay(m.uci)} title={m.opening ? openingTitle(m.opening) : undefined}>
                  <td className="explorer-san">{m.san}</td>
                  <td className="num muted">{Math.round((100 * games) / total)}%</td>
                  <td className="num">{formatGames(games)}</td>
                  <td className="explorer-bar-cell">
                    <div className="result-bar" title={`White ${w}% · Draw ${d}% · Black ${b}% · avg rating ${m.averageRating}`}>
                      <span className="w" style={{ width: `${w}%` }}>{w >= 12 ? `${w}%` : ''}</span>
                      <span className="d" style={{ width: `${d}%` }}>{d >= 12 ? `${d}%` : ''}</span>
                      <span className="b" style={{ width: `${b}%` }}>{b >= 12 ? `${b}%` : ''}</span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <div className="muted small explorer-source">Over-the-board master games, from the Lichess opening explorer</div>
    </div>
  );
}
