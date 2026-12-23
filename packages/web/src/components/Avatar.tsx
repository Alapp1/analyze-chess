import { useState } from 'react';
import { avatarColor, avatarInitial } from '../viewmodel.ts';

/** A player's picture, or their initial on a color derived from the name (also if the image fails to load). */
export function Avatar({ src, name, large }: { src?: string | null; name: string; large?: boolean }) {
  const [failed, setFailed] = useState(false);
  const cls = `avatar ${large ? 'large' : ''}`;
  if (src && !failed) return <img className={cls} src={src} alt="" onError={() => setFailed(true)} />;
  return (
    <div className={`${cls} avatar-default`} style={{ background: avatarColor(name) }} aria-hidden="true">
      {avatarInitial(name)}
    </div>
  );
}
