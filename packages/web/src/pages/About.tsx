import { APP_TITLE, CONTACT, SOURCE_URL } from '@app/core';
import { Nav } from '../components/Nav.tsx';
import { ARTWORK, DATA, SOFTWARE, type Credit } from '../credits.ts';
import { Link } from '../router.tsx';

function CreditTable({ title, credits }: { title: string; credits: Credit[] }) {
  return (
    <section>
      <h3>{title}</h3>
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

const External = ({ href, children }: { href: string; children: string }) => (
  <a href={href} target="_blank" rel="noreferrer">{children}</a>
);

/** What this is, who runs it, and the GPL's "appropriate legal notices". Reachable before setup, so `nav` is optional. */
export function About({ nav = true }: { nav?: boolean }) {
  return (
    <main className="legal">
      {nav ? <Nav /> : <header className="topbar"><Link to="/" className="button">← Home</Link></header>}
      <article>
        <h1>About {APP_TITLE}</h1>
        <p>
          {APP_TITLE} is a free chess analysis and training application. It reviews your Chess.com games with the Stockfish engine,
          and provides puzzles, an opening reference and an analysis board.
        </p>
        <section>
          <h2>Contact</h2>
          <p>
            {APP_TITLE} is operated by {CONTACT.name}. Questions and reports can be sent to{' '}
            <a href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a>. The handling of personal information is described in
            the <Link to="/privacy">Privacy Policy</Link>.
          </p>
        </section>
        <section>
          <h2>License</h2>
          <p>
            Copyright © 2026 the {APP_TITLE} contributors. {APP_TITLE} is free software: you can redistribute it and/or modify it
            under the terms of the <External href="https://www.gnu.org/licenses/gpl-3.0.html">GNU General Public License</External>,
            version 3 or (at your option) any later version. The source code is available
            at <External href={SOURCE_URL}>{SOURCE_URL.replace(/^https:\/\//, '')}</External>.
          </p>
          <p>
            {APP_TITLE} is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY, to the extent permitted by law;
            without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the license for details.
          </p>
        </section>
        <section>
          <h2>Trademarks</h2>
          <p>
            {APP_TITLE} is an independent project. It is not affiliated with, endorsed by, or sponsored by Chess.com or Lichess.
            “Chess.com” is a trademark of its owner. All other trademarks are the property of their respective owners.
          </p>
        </section>
        <section>
          <h2>Methodology</h2>
          <p>
            Win probability is calculated using
            the <External href="https://lichess.org/page/accuracy">method published by Lichess</External>. Accuracy is based on the
            same method, adjusted to be closer to the accuracy Chess.com shows. Results may differ from those shown by other services.
          </p>
        </section>
        <section>
          <h2>Third-Party Notices</h2>
          <p>{APP_TITLE} includes or relies on the following software, artwork and data, each under its own license or terms.</p>
          <CreditTable title="Software" credits={SOFTWARE} />
          <CreditTable title="Artwork" credits={ARTWORK} />
          <CreditTable title="Data" credits={DATA} />
        </section>
      </article>
    </main>
  );
}
