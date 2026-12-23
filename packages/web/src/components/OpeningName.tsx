import { splitOpeningName, type Opening } from '@app/core';

/** "C50 Italian Game: Giuoco Piano". Renders a quiet placeholder when there's no name yet. */
export function OpeningName({ opening, placeholder = '' }: { opening: Opening | null; placeholder?: string }) {
  if (!opening) return placeholder ? <div className="opening muted small">{placeholder}</div> : null;
  const { family, variation } = splitOpeningName(opening.name);
  return (
    <div className="opening" title={`${opening.eco} ${opening.name}`}>
      <span className="eco">{opening.eco}</span>
      <span className="family">{family}</span>
      {variation && <span className="variation">{variation}</span>}
    </div>
  );
}
