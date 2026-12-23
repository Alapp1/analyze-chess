import { SAVED_NAME_MAX, SAVED_NOTE_MAX } from '@app/core';
import { useState, type FormEvent } from 'react';

interface Props {
  title: string;
  initialName: string;
  initialNote?: string;
  /** Short preview of what's being saved, e.g. the line in SAN. */
  preview?: string;
  submitLabel?: string;
  onSave: (name: string, note: string) => Promise<void>;
  onClose: () => void;
}

export function SaveDialog({ title, initialName, initialNote = '', preview, submitLabel = 'Save', onSave, onClose }: Props) {
  const [name, setName] = useState(initialName);
  const [note, setNote] = useState(initialNote);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSave(name, note);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <div className="overlay" onClick={onClose}>
      <form className="card dialog" onSubmit={submit} onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {preview && <p className="muted preview">{preview}</p>}
        <label className="field">
          <span className="muted small">Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={SAVED_NAME_MAX} autoFocus />
        </label>
        <label className="field">
          <span className="muted small">Note (optional)</span>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={SAVED_NOTE_MAX} rows={5} placeholder="What's the idea here?" />
        </label>
        {error && <p className="error">{error}</p>}
        <div className="dialog-actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? 'Saving…' : submitLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
