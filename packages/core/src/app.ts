// The app's name, in one place. Internal identifiers (package scope @app, app.db, CHESS_DATA_DIR) are deliberately name-neutral.
export const APP_NAME = 'postgambit';
export const APP_TITLE = 'Postgambit';
/** Public source code, linked from the About screen as the GPL requires. */
export const SOURCE_URL = 'https://github.com/Alapp1/analyze-chess';

/** The app's tabs, also shown by the account pages' header. Section ids stay when a label changes. */
export const APP_TABS = [
  { id: 'games', label: 'Games', path: '/games' },
  { id: 'players', label: 'Players', path: '/players' },
  { id: 'explore', label: 'Explore', path: '/explore' },
  { id: 'openings', label: 'Openings', path: '/openings' },
  { id: 'puzzles', label: 'Puzzles', path: '/puzzles' },
  { id: 'rush', label: 'Climb', path: '/climb' },
  { id: 'saved', label: 'Saved', path: '/saved' },
] as const;
