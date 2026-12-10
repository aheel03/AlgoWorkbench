import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { ErrorBox, Modal } from './components';
import { api, errorMessage, languageNames } from './lib';
import type { AppContext, CodeTemplate } from './types';

type Match = Pick<CodeTemplate, 'id' | 'title' | 'language' | 'description' | 'category' | 'code' | 'tags'> & { username: string };
type Results = { items: Match[]; hasMore: boolean };

export function PublicTemplateSearch({ ctx, onClose, onSaved }: { ctx: AppContext; onClose: () => void; onSaved?: () => void }) {
  const [term, setTerm] = useState('');
  const [page, setPage] = useState(1);
  const [results, setResults] = useState<Results | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState('');
  const [saved, setSaved] = useState<string[]>([]);
  const query = term.trim();

  useEffect(() => {
    setResults(null);
    setError('');
    if (!query) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ search: query, page: String(page) });
    const timer = setTimeout(() => {
      void api<Results>(ctx, `/public/templates?${params}`, { signal: controller.signal })
        .then(data => { if (!controller.signal.aborted) setResults(data); })
        .catch(e => { if (!controller.signal.aborted) setError(errorMessage(e)); });
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, page]);

  async function saveCopy(item: Match) {
    if (!ctx.session) { onClose(); ctx.requireAuth(); return; }
    setSaving(item.id);
    setError('');
    try {
      const { title, language, description, category, code, tags } = item;
      await api(ctx, '/templates', { method: 'POST', body: JSON.stringify({ title, language, description, category, code, tags, is_public: false }) });
      setSaved(ids => [...ids, item.id]);
      ctx.notify(`Saved a private copy of ${title} to your vault.`);
      onSaved?.();
    } catch (e) { setError(errorMessage(e)); }
    finally { setSaving(''); }
  }

  async function copy(item: Match) {
    try {
      await navigator.clipboard.writeText(item.code);
      ctx.notify(`Copied ${item.title} to the clipboard.`);
      onClose();
    } catch { setError('Allow clipboard access in your browser and try again.'); }
  }

  return <Modal title="Search public templates" onClose={onClose}>
    <label className="vault-search"><Search size={16} /><input type="search" aria-label="Search public templates by name or tag"
      placeholder="Search by template name or tag" maxLength={200} value={term}
      onChange={e => { setTerm(e.target.value); setPage(1); }} /></label>
    <ErrorBox message={error} />
    {query && !results && !error && <p role="status">Searching…</p>}
    {results && <div className="vault-list public-template-results">
      {!results.items.length && <p role="status">No public templates match “{query}”.</p>}
      {results.items.map(item => <article className="vault-item" key={item.id}>
        <h3>{item.title}</h3>
        <p className="vault-item-meta">@{item.username} · {languageNames[item.language]}</p>
        <div className="vault-item-tags">{item.tags.map(tag => <span className="vault-tag" key={tag}>#{tag}</span>)}</div>
        <div className="actions"><button className="button secondary" onClick={() => void copy(item)}>Copy code</button>
          <button className="button secondary" disabled={!!saving || saved.includes(item.id)} onClick={() => void saveCopy(item)}>
            {saved.includes(item.id) ? 'Saved to vault' : saving === item.id ? 'Saving…' : 'Save to my vault'}
          </button></div>
      </article>)}
    </div>}
    {(page > 1 || results?.hasMore) && <div className="vault-pagination">
      <button className="button secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page}</span><button className="button secondary" disabled={!results?.hasMore} onClick={() => setPage(page + 1)}>Next</button>
    </div>}
  </Modal>;
}
