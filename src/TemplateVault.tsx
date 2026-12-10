import { PublicTemplateSearch } from './PublicTemplateSearch';
import { useEffect, useRef, useState } from 'react';
import { BookMarked, Plus, Search, RefreshCw, Save, Code2, Copy, Download, Trash2, LoaderCircle, X, ChevronLeft, ChevronRight, Tag, Folder } from 'lucide-react';
import { Editor, LanguageSelect, Modal, ErrorBox, VisibilityToggle } from './components';
import { api, download, errorMessage, extensions, languageNames, useDraft } from './lib';
import type { AppContext, CodeTemplate, Language, TemplatePage } from './types';
import './template-vault.css';

export type TemplateSource = { title: string; language: Language; code: string; description?: string; category?: string; tags?: string[] };
type TemplateDraft = { id?: string; title: string; language: Language; code: string; description: string; category: string; tagsText: string; is_public: boolean };
const blank: TemplateDraft = { title: '', description: '', language: 'cpp', category: 'General', tagsText: '', code: '', is_public: true };
const categories = ['General', 'Graphs', 'Data structures', 'Dynamic programming', 'Math', 'Strings', 'Geometry', 'Utilities'];
const fingerprint = (draft: TemplateDraft) => JSON.stringify([draft.id || null, draft.title, draft.description, draft.language, draft.category, draft.tagsText, draft.code, draft.is_public]);
const toDraft = (value: CodeTemplate): TemplateDraft => ({ id: value.id, title: value.title, language: value.language, code: value.code, description: value.description, category: value.category, tagsText: value.tags.join(', '), is_public: value.is_public ?? true });
const emptyPage: TemplatePage = { items: [], total: 0, page: 1, pageSize: 12, hasMore: false };

export function TemplateVault({ ctx, active, incoming, onIncomingHandled, onOpen }: {
  ctx: AppContext; active: boolean; incoming: TemplateSource | null; onIncomingHandled: () => void; onOpen: (source: TemplateSource) => void;
}) {
  const [publicSearch, setPublicSearch] = useState(false);
  const [draft, setDraft] = useDraft<TemplateDraft>(`awb-template-${ctx.owner}`, blank);
  const [baseline, setBaseline] = useState(() => {
    try { return localStorage.getItem(`awb-template-saved-${ctx.owner}`) || fingerprint(blank); } catch { return fingerprint(blank); }
  });
  const [showEditor, setShowEditor] = useState(Boolean(draft.id || draft.code || draft.title));
  const [search, setSearch] = useState(''); const [debouncedSearch, setDebouncedSearch] = useState('');
  const [language, setLanguage] = useState<Language | ''>('');
  const [category, setCategory] = useState(''); const [tag, setTag] = useState('');
  const [page, setPage] = useState(1); const [refresh, setRefresh] = useState(0);
  const [results, setResults] = useState<TemplatePage>(emptyPage);
  const [loading, setLoading] = useState(false); const [opening, setOpening] = useState<string | null>(null);
  const [saving, setSaving] = useState(false); const [deleting, setDeleting] = useState(false); const [togglingId, setTogglingId] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null); const [error, setError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ id: string; title: string } | null>(null);
  const [pendingReplace, setPendingReplace] = useState<(() => void) | null>(null);
  const openAbort = useRef<AbortController | null>(null);
  const revision = useRef(0);
  const draftRef = useRef(draft); draftRef.current = draft;
  const dirty = fingerprint(draft) !== baseline;

  useEffect(() => {
    try { localStorage.setItem(`awb-template-saved-${ctx.owner}`, baseline); } catch { /* Account saves remain available if browser storage is full. */ }
  }, [baseline, ctx.owner]);

  useEffect(() => { const timer = setTimeout(() => setDebouncedSearch(search.trim()), 250); return () => clearTimeout(timer); }, [search]);
  useEffect(() => {
    if (!active || !ctx.session) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ page: String(page), pageSize: '12' });
    if (debouncedSearch) query.set('search', debouncedSearch);
    if (language) query.set('language', language);
    if (category) query.set('category', category);
    if (tag) query.set('tag', tag);
    setLoading(true); setListError(null);
    void api<TemplatePage>(ctx, `/templates?${query}`, { signal: controller.signal }).then(data => {
      if (controller.signal.aborted) return;
      if (data.total > 0 && !data.items.length && page > 1) { setPage(Math.max(1, Math.ceil(data.total / 12))); return; }
      setResults(data);
    }).catch(e => { if (!controller.signal.aborted) setListError(errorMessage(e)); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [active, ctx.session?.user.id, debouncedSearch, language, category, tag, page, refresh]);
  useEffect(() => () => openAbort.current?.abort(), []);

  function replace(next: TemplateDraft, saved = false) {
    revision.current++; openAbort.current?.abort(); setOpening(null);
    setDraft(next); setBaseline(fingerprint(saved ? next : blank)); setShowEditor(true); setError(null);
  }
  function confirmReplace(action: () => void) {
    if (dirty && (draft.code.trim() || draft.title.trim() || draft.description.trim() || draft.tagsText.trim())) setPendingReplace(() => action);
    else action();
  }
  useEffect(() => {
    if (!incoming) return;
    const source = incoming;
    confirmReplace(() => replace({
      ...blank,
      title: source.title,
      language: source.language,
      code: source.code,
      description: source.description || '',
      category: source.category || 'General',
      tagsText: source.tags?.join(', ') || '',
      is_public: true,
    }));
    onIncomingHandled();
  }, [incoming]);

  async function open(id: string) {
    openAbort.current?.abort();
    const controller = new AbortController(); openAbort.current = controller;
    setOpening(id); setError(null);
    try {
      const saved = await api<CodeTemplate>(ctx, `/templates/${id}`, { signal: controller.signal });
      if (!controller.signal.aborted) confirmReplace(() => replace(toDraft(saved), true));
    } catch (e) { if (!controller.signal.aborted) setError(errorMessage(e)); }
    finally { if (!controller.signal.aborted) setOpening(null); }
  }
  async function save() {
    if (!ctx.requireAuth() || saving) return;
    const snapshot = draftRef.current, currentRevision = revision.current;
    if (!snapshot.title.trim()) { setError('Enter a template name.'); return; }
    if (!snapshot.category.trim()) { setError('Enter a category.'); return; }
    if (!snapshot.code.trim()) { setError('Enter some template code.'); return; }
    const tags = [...new Set(snapshot.tagsText.split(',').map(value => value.trim().toLowerCase()).filter(Boolean))];
    if (tags.length > 8 || tags.some(value => value.length > 24)) { setError('Use up to 8 tags, each 24 characters or fewer.'); return; }
    setSaving(true); setError(null);
    try {
      const { id, tagsText, ...fields } = snapshot;
      const saved = await api<CodeTemplate>(ctx, id ? `/templates/${id}` : '/templates', { method: id ? 'PATCH' : 'POST', body: JSON.stringify({ ...fields, tags }) });
      if (revision.current === currentRevision) {
        const normalized = toDraft(saved);
        setDraft(current => fingerprint(current) === fingerprint(snapshot) ? normalized : { ...current, id: saved.id });
        setBaseline(fingerprint(normalized));
      }
      setRefresh(value => value + 1); ctx.notify(id ? 'Template updated.' : 'Template saved to your vault.');
    } catch (e) { if (revision.current === currentRevision) setError(errorMessage(e)); }
    finally { setSaving(false); }
  }
  async function remove() {
    if (!pendingDelete) return; setDeleting(true); setError(null);
    const id = pendingDelete.id;
    try {
      await api(ctx, `/templates/${id}`, { method: 'DELETE' });
      if (draftRef.current.id === id) { replace(blank, true); setShowEditor(false); }
      setPendingDelete(null); setRefresh(value => value + 1); ctx.notify('Template deleted.');
    } catch (e) { setError(errorMessage(e)); } finally { setDeleting(false); }
  }
  useEffect(() => {
    if (!active || !ctx.session || !showEditor) return;
    const key = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && !pendingReplace && !pendingDelete) { event.preventDefault(); void save(); }
    };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  });
  function filterCategory(value: string) { setCategory(value); setPage(1); }
  function filterTag(value: string) { setTag(value); setPage(1); }
  function clearFilters() { setSearch(''); setLanguage(''); setCategory(''); setTag(''); setPage(1); }
  async function toggleVisibility(id: string, nextPublic: boolean, title: string) {
    if (!ctx.requireAuth() || togglingId) return;
    setTogglingId(id); setListError(null);
    try {
      const updated = await api<{ id: string; is_public: boolean }>(ctx, `/templates/${id}/visibility`, { method: 'PATCH', body: JSON.stringify({ is_public: nextPublic }) });
      setResults(prev => ({ ...prev, items: prev.items.map(item => item.id === id ? { ...item, is_public: updated.is_public } : item) }));
      if (draftRef.current.id === id) {
        setDraft(current => ({ ...current, is_public: updated.is_public }));
        setBaseline(currentBaseline => {
          try {
            const parsed = JSON.parse(currentBaseline);
            if (Array.isArray(parsed) && parsed[0] === id) { parsed[7] = updated.is_public; return JSON.stringify(parsed); }
          } catch { /* Keep baseline intact if format differs. */ }
          return currentBaseline;
        });
      }
      ctx.notify(`${title || 'Template'} is now ${updated.is_public ? 'public' : 'private'}.`);
    } catch (e) { setListError(errorMessage(e)); }
    finally { setTogglingId(null); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(draft.code); ctx.notify('Template code copied.'); }
    catch { setError('Could not copy code. Select it in the editor or export the file.'); }
  }

  return <div className="page-content template-vault" hidden={!active}>
    <div className="page-heading vault-heading"><div className="eyebrow"><span className="tiny-square" /> TEMPLATE VAULT</div><div className="actions"><button className="button secondary" onClick={() => setPublicSearch(true)}><Search size={15} /> Search public templates</button>{ctx.session && <><button className="button secondary" aria-label="Refresh templates" disabled={loading} onClick={() => setRefresh(value => value + 1)}><RefreshCw size={15} className={loading ? 'spin' : ''} /> Refresh</button><button className="button primary" onClick={() => confirmReplace(() => replace(blank))}><Plus size={15} /> New template</button></>}</div></div>
    {!ctx.session ? <div className="panel empty-library"><BookMarked size={36} /><h2>Sign in to use the Template Vault</h2><p>Save reusable code and manage whether each template is public or private.</p><button className="button primary" onClick={ctx.requireAuth}>Sign in / Sign up</button></div> : <>
      <div className="vault-filters"><label className="vault-search"><Search size={17} /><input aria-label="Search templates" placeholder="Search names, tags, notes, or code" maxLength={200} value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} /></label><select aria-label="Filter templates by language" value={language} onChange={e => { setLanguage(e.target.value as Language | ''); setPage(1); }}><option value="">All languages</option>{Object.entries(languageNames).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></div>
      {(category || tag) && <div className="vault-active-filters">{category && <button onClick={() => filterCategory('')}><Folder size={13} />{category}<X size={13} /></button>}{tag && <button onClick={() => filterTag('')}><Tag size={13} />{tag}<X size={13} /></button>}<button className="text-button" onClick={clearFilters}>Clear filters</button></div>}
      <ErrorBox message={listError} />
      <div className="vault-layout">
        <section className="panel vault-list-panel" aria-label="Saved templates"><div className="panel-header"><h2><BookMarked size={16} /> Saved templates</h2><span className="count-tag">{results.total}</span></div>
          {loading ? <div className="empty-library"><LoaderCircle className="spin" size={24} /><span>Loading templates…</span></div> : !results.items.length ? <div className="empty-library"><BookMarked size={29} /><h3>{search || language || category || tag ? 'No matching templates' : 'No saved templates'}</h3><p>{search || language || category || tag ? 'Try another search or clear the filters.' : 'Create a template or save code from the IDE.'}</p>{(search || language || category || tag) && <button className="button secondary" onClick={clearFilters}>Clear filters</button>}</div> : <div className="vault-list">{results.items.map(item => <article key={item.id} className={`vault-item ${draft.id === item.id ? 'selected' : ''}`}><button className="vault-item-main" aria-label={`Open template ${item.title}`} aria-pressed={draft.id === item.id} disabled={opening === item.id} onClick={() => void open(item.id)}><span className="vault-item-title">{opening === item.id ? <LoaderCircle className="spin" size={16} /> : <Code2 size={16} />}<strong>{item.title}</strong></span><span className="vault-item-meta">{languageNames[item.language]} · {new Date(item.updated_at).toLocaleDateString()}</span>{item.description && <span className="vault-item-description">{item.description}</span>}</button><div className="vault-item-footer"><div className="vault-item-tags"><button className="vault-category" onClick={() => filterCategory(item.category)}>{item.category}</button>{item.tags.map(value => <button className="vault-tag" key={value} onClick={() => filterTag(value)}>#{value}</button>)}</div><VisibilityToggle compact isPublic={item.is_public ?? true} disabled={togglingId === item.id} itemName={item.title} onToggle={() => void toggleVisibility(item.id, !(item.is_public ?? true), item.title)} /></div></article>)}</div>}
          <div className="vault-pagination"><button className="icon-button" aria-label="Previous templates page" disabled={page === 1 || loading} onClick={() => setPage(value => value - 1)}><ChevronLeft size={18} /></button><span>Page {page}{results.total > 0 ? ` of ${Math.max(1, Math.ceil(results.total / results.pageSize))}` : ''}</span><button className="icon-button" aria-label="Next templates page" disabled={!results.hasMore || loading} onClick={() => setPage(value => value + 1)}><ChevronRight size={18} /></button></div>
        </section>
        {showEditor ? <section className="panel vault-editor-panel" aria-label="Template editor"><div className="panel-header"><h2><Code2 size={16} />{draft.id ? 'Edit template' : 'New template'}</h2><span className="micro-label">{dirty ? 'UNSAVED CHANGES' : draft.id ? 'SAVED TO ACCOUNT' : 'DRAFT'}</span></div>
          <form onSubmit={event => { event.preventDefault(); void save(); }}><div className="vault-fields"><label className="vault-title-field">Template name<input aria-label="Template name" value={draft.title} maxLength={100} placeholder="e.g. Disjoint Set Union" required onChange={e => setDraft(current => ({ ...current, title: e.target.value }))} /></label><label>Language<LanguageSelect label="Template language" value={draft.language} onChange={value => setDraft(current => ({ ...current, language: value }))} /></label><label>Category<input aria-label="Template category" list="template-categories" maxLength={40} value={draft.category} required onChange={e => setDraft(current => ({ ...current, category: e.target.value }))} /><datalist id="template-categories">{categories.map(value => <option value={value} key={value} />)}</datalist></label><label>Tags<input aria-label="Template tags" maxLength={210} placeholder="graph, dsu, connectivity" value={draft.tagsText} onChange={e => setDraft(current => ({ ...current, tagsText: e.target.value }))} /><span className="field-help">Comma-separated · up to 8 tags</span></label><div className="visibility-row vault-title-field"><span><strong>Visibility</strong><small>{draft.is_public ? 'Visible on your public profile' : 'Hidden from other users'}</small></span><VisibilityToggle isPublic={draft.is_public} onToggle={() => setDraft(current => ({ ...current, is_public: !current.is_public }))} itemName="template" /></div><label className="vault-description-field">Notes<textarea aria-label="Template notes" rows={2} maxLength={2000} placeholder="Usage, complexity, or assumptions (optional)" value={draft.description} onChange={e => setDraft(current => ({ ...current, description: e.target.value }))} /></label></div>
            <div className="vault-code-header"><span>template.{extensions[draft.language]}</span><span>{draft.code.split('\n').length} lines</span></div><Editor label="Template source code" code={draft.code} language={draft.language} height="360px" onChange={code => setDraft(current => ({ ...current, code }))} />
            <div className="vault-editor-actions"><button className="button primary" type="submit" disabled={saving}>{saving ? <LoaderCircle className="spin" size={15} /> : <Save size={15} />}{saving ? 'Saving…' : 'Save template'}</button><button type="button" className="button secondary" disabled={!draft.code.trim()} onClick={() => onOpen({ title: draft.title.trim() || 'template', language: draft.language, code: draft.code })}><Code2 size={15} /> Open in IDE</button><button className="icon-button" type="button" aria-label="Copy template code" title="Copy code" disabled={!draft.code} onClick={() => void copy()}><Copy size={16} /></button><button className="icon-button" type="button" aria-label="Export template code" title="Export source" disabled={!draft.code} onClick={() => download(`${draft.title.trim().replace(/[^a-z0-9_-]/gi, '_') || 'template'}.${extensions[draft.language]}`, draft.code)}><Download size={16} /></button>{draft.id && <button type="button" className="icon-button danger-hover vault-delete" aria-label="Delete template" title="Delete template" disabled={saving} onClick={() => setPendingDelete({ id: draft.id!, title: draft.title || 'this template' })}><Trash2 size={16} /></button>}</div>
          </form><div className="vault-draft-note">Draft edits are stored in this browser. Save to your account to access them on other devices.</div>{!pendingDelete && <ErrorBox message={error} />}
        </section> : <div className="panel empty-library vault-empty-editor"><Code2 size={35} /><h2>Select a template</h2><p>Open a saved template to view or edit its code, or create a new one.</p><button className="button secondary" onClick={() => replace(blank)}><Plus size={15} /> New template</button>{error && <ErrorBox message={error} />}</div>}
      </div>
    </>}
    {active && publicSearch && <PublicTemplateSearch ctx={ctx} onClose={() => setPublicSearch(false)} onSaved={() => setRefresh(v => v + 1)} />}
    {pendingReplace && <Modal title="Discard template edits?" onClose={() => setPendingReplace(null)}><p className="muted">This template has unsaved changes. Save or export it before replacing the draft.</p><div className="actions modal-actions"><button className="button secondary" onClick={() => setPendingReplace(null)}>Keep editing</button><button className="button primary" onClick={() => { pendingReplace(); setPendingReplace(null); }}>Discard changes</button></div></Modal>}
    {pendingDelete && <Modal title="Delete template?" onClose={() => { if (!deleting) setPendingDelete(null); }}><p className="muted">Permanently delete “{pendingDelete.title}” from your vault?</p><ErrorBox message={error} /><div className="actions modal-actions"><button className="button secondary" disabled={deleting} onClick={() => setPendingDelete(null)}>Cancel</button><button className="button danger" disabled={deleting} onClick={() => void remove()}>{deleting ? 'Deleting…' : 'Delete template'}</button></div></Modal>}
  </div>;
}
