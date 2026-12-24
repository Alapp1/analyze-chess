import type { Color, Label } from '@app/core';
import { LABEL_META, LABEL_ORDER } from '../viewmodel.ts';
import { ColorTag } from './ColorTag.tsx';
import { LabelGlyph } from './LabelGlyph.tsx';

/**
 * How many moves of each kind both players made, `first`'s count first. Rows beside the move list,
 * or a compact strip of columns above it where the rows wouldn't all fit (see .counts in styles.css).
 */
export function LabelCounts({ counts, first, names }: { counts: Record<Label, Record<Color, number>>; first: Color; names: Record<Color, string> }) {
  const second: Color = first === 'white' ? 'black' : 'white';
  return (
    <ul className="counts" aria-label="Moves by category">
      <li className="counts-head" aria-hidden="true">
        <span />
        <span className="count-name" />
        <span title={names[first]}><ColorTag color={first} short /></span>
        <span title={names[second]}><ColorTag color={second} short /></span>
      </li>
      {LABEL_ORDER.map((l) => {
        const [a, b] = [counts[l][first], counts[l][second]];
        const text = `${LABEL_META[l].text}: ${names[first]} ${a}, ${names[second]} ${b}`;
        return (
          <li key={l} className={a + b === 0 ? 'none' : ''} title={text} aria-label={text}>
            <span className="glyph" style={{ background: LABEL_META[l].color }}>
              <LabelGlyph label={l} />
            </span>
            <span className="count-name">{LABEL_META[l].text}</span>
            <span className="count">{a}</span>
            <span className="count">{b}</span>
          </li>
        );
      })}
    </ul>
  );
}
