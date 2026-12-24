import 'chessground/assets/chessground.base.css';
import 'chessground/assets/chessground.brown.css';
import 'chessground/assets/chessground.cburnett.css';
import './styles.css';
import { Fragment, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { WEBSITE } from './mode.ts';
import { prepareSound } from './sound.ts';

// The website's parts (the browser engine and its storage) are only loaded there.
const Services = WEBSITE ? (await import('./website/Website.tsx')).Website : Fragment;

prepareSound();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Services>
      <App />
    </Services>
  </StrictMode>,
);
