import { useEffect, useRef, type ReactNode } from 'react';
import { APP_TABS, APP_TITLE } from '@app/core';
import { Link } from '../router.tsx';
import { AccountButton } from './AccountButton.tsx';
import { Icon } from './Icon.tsx';
import { Logo } from './Logo.tsx';

export type Section = (typeof APP_TABS)[number]['id'] | 'home' | 'settings';

/** Top bar shared by the main sections. `children` go on the right. */
export function Nav({ active, children }: { active?: Section; children?: ReactNode }) {
  // On a phone the tabs scroll sideways: start with the current one in view.
  const tabs = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = tabs.current;
    const tab = el?.querySelector<HTMLElement>('.tab.active');
    if (el && tab) el.scrollLeft += tab.getBoundingClientRect().left - el.getBoundingClientRect().left - 60;
  }, [active]);

  return (
    <header className="topbar">
      <Link to="/" className="brand" title={`${APP_TITLE} home`} ariaLabel={`${APP_TITLE} home`}>
        <Logo />
      </Link>
      <nav className="tabs" ref={tabs}>
        {APP_TABS.map((s) => (
          <Link key={s.id} to={s.path} className={`tab ${s.id === active ? 'active' : ''}`}>
            {s.label}
          </Link>
        ))}
      </nav>
      <span className="spacer" />
      {children}
      <AccountButton />
      <Link to="/settings" className={`button icon-button ${active === 'settings' ? 'active' : ''}`} title="Settings" ariaLabel="Settings">
        <Icon name="settings" />
      </Link>
    </header>
  );
}
