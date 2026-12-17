"use client";

/** Sticky bottom bar of a settings form: it appears only while there are unsaved changes. A saved or failed result stays as a quiet status line. */
export function SaveBar({ dirty, busy, error, ok, onDiscard }: { dirty: boolean; busy: boolean; error: string; ok: string; onDiscard: () => void }) {
  return (
    <>
      {error && <p role="alert" className="g-error" style={{ margin: 0 }}>{error}</p>}
      {ok && !dirty && <p role="status" className="g-ok" style={{ margin: 0 }}>{ok}</p>}
      {dirty && (
        <div className="sv-bar" data-testid="save-bar">
          <span className="sv-msg">You have unsaved changes.</span>
          <button type="button" className="btn" onClick={onDiscard} disabled={busy}>Discard</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
        </div>
      )}
    </>
  );
}
