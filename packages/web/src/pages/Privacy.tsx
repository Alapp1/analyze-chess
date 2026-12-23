import { PRIVACY_POLICY, PRIVACY_UPDATED, SOURCE_URL } from '@app/core';
import { Nav } from '../components/Nav.tsx';
import { Link } from '../router.tsx';

/** The privacy policy. Reachable before setup, so `nav` is optional. */
export function Privacy({ nav = true }: { nav?: boolean }) {
  return (
    <main className="about">
      {nav ? <Nav /> : <header className="topbar"><Link to="/" className="button">← Home</Link></header>}
      <section className="card">
        <h1>Privacy</h1>
        <p className="muted">Last updated {PRIVACY_UPDATED}</p>
      </section>
      {PRIVACY_POLICY.map((s) => (
        <section key={s.title} className="card">
          <h2>{s.title}</h2>
          {s.paragraphs.map((p) => <p key={p}>{p}</p>)}
        </section>
      ))}
      <section className="card">
        <p>
          Source code and contact: <a href={SOURCE_URL} target="_blank" rel="noreferrer">{SOURCE_URL.replace(/^https:\/\//, '')}</a>
        </p>
      </section>
    </main>
  );
}
