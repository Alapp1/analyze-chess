import type { ReactNode } from 'react';
import { APP_TITLE } from '@app/core';
import { Link } from '../router.tsx';
import { Icon } from './Icon.tsx';

export type Section = 'home' | 'games' | 'players' | 'explore' | 'openings' | 'puzzles' | 'rush' | 'saved';

const SECTIONS: { id: Section; label: string; to: string }[] = [
  { id: 'games', label: 'Games', to: '/games' },
  { id: 'players', label: 'Players', to: '/players' },
  { id: 'explore', label: 'Explore', to: '/explore' },
  { id: 'openings', label: 'Openings', to: '/openings' },
  { id: 'puzzles', label: 'Puzzles', to: '/puzzles' },
  { id: 'rush', label: 'Rush', to: '/rush' },
  { id: 'saved', label: 'Saved', to: '/saved' },
];

/** Top bar shared by the main sections. `children` go on the right. */
export function Nav({ active, children }: { active?: Section; children?: ReactNode }) {
  return (
    <header className="topbar nav">
      <Link to="/" className="brand" title="Home">
        {APP_TITLE}
      </Link>
      <nav className="tabs">
        {SECTIONS.map((s) => (
          <Link key={s.id} to={s.to} className={`tab ${s.id === active ? 'active' : ''}`}>
            {s.label}
          </Link>
        ))}
      </nav>
      <span className="spacer" />
      {children}
      <Link to="/settings" className="button icon-button" title="Settings" ariaLabel="Settings">
        <Icon name="settings" />
      </Link>
    </header>
  );
}
