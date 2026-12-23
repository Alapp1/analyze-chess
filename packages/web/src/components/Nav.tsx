import type { ReactNode } from 'react';
import { Link } from '../router.tsx';

export type Section = 'games' | 'explore' | 'puzzles' | 'rush' | 'saved';

const SECTIONS: { id: Section; label: string; to: string }[] = [
  { id: 'games', label: 'Games', to: '/' },
  { id: 'explore', label: 'Explore', to: '/explore' },
  { id: 'puzzles', label: 'Puzzles', to: '/puzzles' },
  { id: 'rush', label: 'Rush', to: '/rush' },
  { id: 'saved', label: 'Saved', to: '/saved' },
];

/** Top bar shared by the main sections. `children` go on the right. */
export function Nav({ active, children }: { active?: Section; children?: ReactNode }) {
  return (
    <header className="topbar nav">
      <nav className="tabs">
        {SECTIONS.map((s) => (
          <Link key={s.id} to={s.to} className={`tab ${s.id === active ? 'active' : ''}`}>
            {s.label}
          </Link>
        ))}
      </nav>
      <span className="spacer" />
      {children}
      <Link to="/about" className="button">
        About
      </Link>
      <Link to="/settings" className="button">
        Settings
      </Link>
    </header>
  );
}
