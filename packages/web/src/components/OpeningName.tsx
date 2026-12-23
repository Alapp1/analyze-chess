import { splitOpeningName, type Opening } from '@app/core';
import { openingTitle } from '../viewmodel.ts';

/** "Italian Game: Giuoco Piano" (the ECO code is in the tooltip). Renders a quiet placeholder when there's no name yet. */
export function OpeningName({ opening, placeholder = '' }: { opening: Opening | null; placeholder?: string }) {
  if (!opening) return placeholder ? <div className="opening muted small">{placeholder}</div> : null;
  const { family, variation } = splitOpeningName(opening.name);
  return (
    <div className="opening" title={openingTitle(opening)}>
      <span className="family">{family}</span>
      {variation && <span className="variation">{variation}</span>}
    </div>
  );
}
