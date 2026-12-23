import { useState, type MouseEvent } from 'react';
import { useFollowed } from '../hooks.ts';

export function FollowButton({ username, small }: { username: string; small?: boolean }) {
  const { names, isFollowed, follow, unfollow } = useFollowed();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!names) return null;
  const on = isFollowed(username);
  const toggle = async (e: MouseEvent) => {
    e.stopPropagation(); // buttons sit inside clickable rows
    setBusy(true);
    setError(null);
    try {
      await (on ? unfollow(username) : follow(username));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <button className={`follow ${on ? 'on' : ''} ${small ? 'small' : ''}`} onClick={toggle} disabled={busy} title={error ?? undefined}>
      {on ? 'Following' : 'Follow'}
    </button>
  );
}
