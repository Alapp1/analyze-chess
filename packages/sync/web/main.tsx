import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { getConfig } from './client.ts';

// Sign-in only works at the site's own address, so an old one leads there.
void getConfig().then(
  ({ moved }) => {
    if (moved) location.replace(moved + location.pathname + location.search);
  },
  () => {},
);

createRoot(document.getElementById('root')!).render(<App />);
