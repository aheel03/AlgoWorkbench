import { PublicTemplateSearch } from './PublicTemplateSearch';
import { useEffect, useState } from 'react';
import { ClipboardCopy } from 'lucide-react';
import { Modal, ErrorBox } from './components';
import { api, errorMessage, languageNames } from './lib';
import type { AppContext, CodeTemplate } from './types';

type ClipboardTemplate = Pick<CodeTemplate, 'id' | 'title' | 'language' | 'code'>;
type Results = { items: ClipboardTemplate[]; hasMore: boolean };

export function ImportCode({ ctx, onClose }: { ctx: AppContext; onClose: () => void }) {
  const [publicSearch, setPublicSearch] = useState(!ctx.session);
  const [page, setPage] = useState(1);
  const [results, setResults] = useState<Results | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const { client, session } = ctx;
  useEffect(() => {
    if (publicSearch || !session) return;
    const controller = new AbortController();
    setResults(null);
    setError(null);
    void api<Results>(ctx, `/templates?view=clipboard&page=${page}&pageSize=8`, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setResults(data); })
      .catch(e => { if (!controller.signal.aborted) setError(errorMessage(e)); });
    return () => controller.abort();
  }, [client, session?.user.id, page, publicSearch]);

  async function copy(template: ClipboardTemplate) {
    setCopying(true);
    try {
      await navigator.clipboard.writeText(template.code);
      ctx.notify(`Copied ${template.title} to the clipboard.`);
      onClose();
    } catch {
      setError('Could not copy the code. Allow clipboard access in your browser and try again.');
    } finally {
      setCopying(false);
    }
  }

  if (publicSearch) return <PublicTemplateSearch ctx={ctx} onClose={onClose} />;
  return <Modal title="Import code" onClose={onClose}>
    <p className="muted">Choose a saved template to copy its code, then paste it anywhere in the editor.</p>
    <button className="button secondary" onClick={() => setPublicSearch(true)}>Search public templates</button>
    <ErrorBox message={error} />
    {!results && !error && <p role="status">Loading templates…</p>}
    {results && <>
      {!results.items.length && <p>{page === 1 ? 'Your Template Vault is empty. Save a template to import its code.' : 'No templates on this page.'}</p>}
      <div className="vault-list import-code-list">{results.items.map(template =>
        <button key={template.id} className="vault-item-main" disabled={copying} onClick={() => void copy(template)}>
          <span className="vault-item-title"><ClipboardCopy size={16} /><strong>{template.title}</strong></span>
          <span className="vault-item-meta">{languageNames[template.language]}</span>
        </button>
      )}</div>
    </>}
    {(page > 1 || results?.hasMore) && <div className="vault-pagination">
      <button className="button secondary" disabled={page === 1 || copying} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page}</span>
      <button className="button secondary" disabled={!results?.hasMore || copying} onClick={() => setPage(page + 1)}>Next</button>
    </div>}
  </Modal>;
}
