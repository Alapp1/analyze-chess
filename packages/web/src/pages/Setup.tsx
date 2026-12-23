import type { Settings } from '@app/core';
import { useState, type FormEvent } from 'react';
import { Link, navigate } from '../router.tsx';
import { useService } from '../service.ts';

export function Setup({ settings, onSaved }: { settings: Settings; onSaved: (s: Settings) => void }) {
  const service = useService();
  const [username, setUsername] = useState(settings.username ?? '');
  const [count, setCount] = useState(settings.preAnalyzeCount);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const saved = await service.saveSettings({ username, preAnalyzeCount: count });
      onSaved(saved);
      navigate('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="setup">
      <form onSubmit={submit} className="card">
        <h1>{settings.username ? 'Settings' : 'Welcome'}</h1>
        <label>
          chess.com username
          <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="e.g. AidenLapp" autoFocus required />
        </label>
        <label>
          Pre-analyze the newest
          <span className="inline">
            <input type="number" min={0} max={50} value={count} onChange={(e) => setCount(Number(e.target.value))} /> games
          </span>
        </label>
        {error && <p className="error">{error}</p>}
        <button type="submit" disabled={saving}>
          {saving ? 'Saving…' : 'Save'}
        </button>
        <Link to="/about" className="muted small about-link">
          About, license and credits
        </Link>
      </form>
    </main>
  );
}
