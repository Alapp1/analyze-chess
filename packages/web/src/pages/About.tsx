import { APP_NAME, APP_TITLE, SOURCE_URL } from '@app/core';
import { Nav } from '../components/Nav.tsx';
import { ARTWORK, DATA, SOFTWARE, type Credit } from '../credits.ts';
import { Link } from '../router.tsx';

function CreditTable({ title, credits }: { title: string; credits: Credit[] }) {
  return (
    <section className="card">
      <h2>{title}</h2>
      <table className="credits">
        <tbody>
          {credits.map((c) => (
            <tr key={c.name}>
              <td>
                <a href={c.url} target="_blank" rel="noreferrer">{c.name}</a>
              </td>
              <td className="muted">{c.use}</td>
              <td className="license">{c.license}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** License, source and credits: the GPL's "appropriate legal notices". Reachable before setup, so `nav` is optional. */
export function About({ nav = true }: { nav?: boolean }) {
  return (
    <main className="about">
      {nav ? <Nav /> : <header className="topbar"><Link to="/" className="button">← Home</Link></header>}
      <section className="card">
        <h1>About {APP_TITLE}</h1>
        <p>
          Copyright © 2026 the {APP_NAME} contributors. {APP_TITLE} is free software: you can redistribute it and/or modify it
          under the terms of the{' '}
          <a href="https://www.gnu.org/licenses/gpl-3.0.html" target="_blank" rel="noreferrer">GNU General Public License</a>, version 3
          or (at your option) any later version.
        </p>
        <p>It comes with ABSOLUTELY NO WARRANTY, to the extent permitted by law. See the license for details.</p>
        <p>
          Source code: <a href={SOURCE_URL} target="_blank" rel="noreferrer">{SOURCE_URL.replace(/^https:\/\//, '')}</a>
        </p>
        <p className="muted">
          Not affiliated with, endorsed by, or sponsored by Chess.com. "Chess.com" is a trademark of its owner. Win probability and
          accuracy follow{' '}
          <a href="https://lichess.org/page/accuracy" target="_blank" rel="noreferrer">Lichess's published method</a>.
        </p>
      </section>
      <CreditTable title="Software" credits={SOFTWARE} />
      <CreditTable title="Artwork" credits={ARTWORK} />
      <CreditTable title="Data" credits={DATA} />
    </main>
  );
}
