import { useState, type ChangeEvent, type FormEvent } from 'react';
import { navigate } from '../router.tsx';
import { useService } from '../service.ts';

/** Paste or upload a PGN; on success, opens the game for review. */
export function ImportDialog({ onClose }: { onClose: () => void }) {
  const service = useService();
  const [pgn, setPgn] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) setPgn(await file.text());
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { id } = await service.importPgn(pgn);
      navigate(`/game/${encodeURIComponent(id)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <div className="overlay" onClick={onClose}>
      <form className="card dialog" onSubmit={submit} onClick={(e) => e.stopPropagation()}>
        <h2>Import a game</h2>
        <textarea value={pgn} onChange={(e) => setPgn(e.target.value)} placeholder="Paste PGN here…" rows={12} autoFocus />
        <label className="file">
          or choose a file <input type="file" accept=".pgn,text/plain" onChange={onFile} />
        </label>
        {error && <p className="error">{error}</p>}
        <div className="dialog-actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy || !pgn.trim()}>
            {busy ? 'Importing…' : 'Review'}
          </button>
        </div>
      </form>
    </div>
  );
}
