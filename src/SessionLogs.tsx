import { useEffect, useState } from 'react';
import { Download, Trash2 } from 'lucide-react';
import { ErrorBox, Modal } from './components';
import { api, errorMessage } from './lib';
import type { AppContext } from './types';

type Log = { id: string; started_at: string; ended_at: string; event_count: number };
type Results = { items: Log[]; hasMore: boolean };

export function SessionLogs({ ctx, username, isOwner, revision }: {
  ctx: AppContext; username: string; isOwner: boolean; revision: number;
}) {
  const [page, setPage] = useState(1);
  const [results, setResults] = useState<Results | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [pending, setPending] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const route = `/public/profiles/${encodeURIComponent(username)}/session-logs`;

  useEffect(() => {
    const controller = new AbortController();
    setResults(null);
    setError(null);
    void api<Results>(ctx, `${route}?page=${page}`, { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        if (!data.items.length && page > 1) setPage(page - 1);
        else setResults(data);
      })
      .catch(error => { if (!controller.signal.aborted) setError(errorMessage(error)); });
    return () => controller.abort();
  }, [route, page, reload, revision]);

  async function remove() {
    if (!pending || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await api(ctx, `/session-logs/${pending}`, { method: 'DELETE' });
      setPending(null);
      setReload(value => value + 1);
      ctx.notify('Session log removed from your profile.');
    } catch (error) { setError(errorMessage(error)); }
    finally { setDeleting(false); }
  }

  return <div className="session-log-list" role="tabpanel" aria-label="Session logs">
    {!pending && <ErrorBox message={error} />}
    {!results && !error && <p role="status">Loading session logs…</p>}
    {results && <>
      {!results.items.length && <p>No published session logs yet.</p>}
      {results.items.map(log => <div className="session-log-row" key={log.id}>
        <div>
          <strong><time dateTime={log.started_at}>{new Date(log.started_at).toLocaleString()}</time></strong>
          <p className="muted small-text">
            Ended <time dateTime={log.ended_at}>{new Date(log.ended_at).toLocaleString()}</time> · {log.event_count} events
          </p>
        </div>
        <div className="actions">
          <a className="button secondary" download href={`/api${route}/${log.id}`}><Download size={15} /> Download JSON</a>
          {isOwner && <button type="button" className="icon-button danger-hover" aria-label="Delete session log" onClick={() => setPending(log.id)}><Trash2 size={16} /></button>}
        </div>
      </div>)}
      {(page > 1 || results.hasMore) && <div className="vault-pagination">
        <button className="button secondary" disabled={page === 1} onClick={() => setPage(value => value - 1)}>Previous</button>
        <span>Page {page}</span>
        <button className="button secondary" disabled={!results.hasMore} onClick={() => setPage(value => value + 1)}>Next</button>
      </div>}
    </>}
    {pending && <Modal title="Delete session log?" onClose={() => { if (!deleting) setPending(null); }}>
      <p>This removes the log from your public profile.</p>
      <ErrorBox message={error} />
      <div className="actions modal-actions">
        <button className="button secondary" disabled={deleting} onClick={() => setPending(null)}>Keep log</button>
        <button className="button danger" disabled={deleting} onClick={() => void remove()}>Delete log</button>
      </div>
    </Modal>}
  </div>;
}
