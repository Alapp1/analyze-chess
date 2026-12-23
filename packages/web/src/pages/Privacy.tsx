import { PRIVACY_POLICY, PRIVACY_UPDATED } from '@app/core';
import { Nav } from '../components/Nav.tsx';
import { Link } from '../router.tsx';

/** The privacy policy. Reachable before setup, so `nav` is optional. */
export function Privacy({ nav = true }: { nav?: boolean }) {
  return (
    <main className="legal">
      {nav ? <Nav /> : <header className="topbar"><Link to="/" className="button">← Home</Link></header>}
      <article>
        <h1>Privacy Policy</h1>
        <p className="muted">Last updated: {PRIVACY_UPDATED}</p>
        {PRIVACY_POLICY.map((s, i) => (
          <section key={s.title}>
            <h2>{i + 1}. {s.title}</h2>
            {s.paragraphs.map((p) => <p key={p}>{p}</p>)}
            {s.items && (
              <dl>
                {s.items.map((x) => (
                  <div key={x.term}>
                    <dt>{x.term}</dt>
                    <dd>{x.text}</dd>
                  </div>
                ))}
              </dl>
            )}
          </section>
        ))}
      </article>
    </main>
  );
}
