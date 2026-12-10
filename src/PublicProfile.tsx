import { SessionLogs } from './SessionLogs';
import { Avatar } from './Avatar';
import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowBigUp, BookMarked, Calendar, Code2, Copy, Download, FileCode2, Globe, LoaderCircle, MessageSquare, PanelsTopLeft, Share2, UserRound } from 'lucide-react';
import { serializeSvg, type BoardDocument } from '../shared/whiteboard.js';
import { BoardPreview } from './BoardPreview';
import { Editor, ErrorBox, Modal } from './components';
import { ActivityHeatmap } from './Heatmap';
import { api, download, errorMessage, extensions, languageNames } from './lib';
import { themeColor } from './theme';
import type {
  AppContext, Language, PublicProfileResponse, PublicSolutionDetail,
  PublicTemplateDetail, PublicWhiteboardDetail, Solution,
} from './types';
import './community.css';

type Tab = 'solutions' | 'templates' | 'whiteboards' | 'posts' | 'session-logs';
type PreviewState =
  | { kind: 'solution'; item: PublicSolutionDetail }
  | { kind: 'template'; item: PublicTemplateDetail }
  | { kind: 'whiteboard'; item: PublicWhiteboardDetail };

export function PublicProfile({ ctx, username, active, sessionLogRevision, onBack, onEditAccount, onOpenSolution, onOpenTemplateInIDE, onSaveTemplateToVault, onOpenWhiteboard, onOpenPost }: {
  ctx: AppContext;
  username: string;
  active: boolean;
  sessionLogRevision: number;
  onBack: () => void;
  onEditAccount: () => void;
  onOpenSolution: (solution: Solution) => void;
  onOpenTemplateInIDE: (source: { title: string; language: Language; code: string }) => void;
  onSaveTemplateToVault: (source: { title: string; language: Language; code: string; description: string; category: string; tags: string[] }) => void;
  onOpenWhiteboard: (board: { title: string; document: BoardDocument }) => void;
  onOpenPost: (id: string) => void;
}) {
  const [data, setData] = useState<PublicProfileResponse | null>(null);
  const [year, setYear] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>('solutions');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  useEffect(() => { setYear(null); setPreview(null); setTab('solutions'); }, [username]);

  useEffect(() => {
    if (!active || !username) return;
    const controller = new AbortController();
    const tzOffset = -new Date().getTimezoneOffset();
    const query = new URLSearchParams({ tzOffset: String(tzOffset) });
    if (year !== null) query.set('year', String(year));
    setLoading(true); setError(null);
    void api<PublicProfileResponse>(ctx, `/public/profiles/${encodeURIComponent(username)}?${query}`, { signal: controller.signal })
      .then(res => { if (!controller.signal.aborted) setData(res); })
      .catch(e => { if (!controller.signal.aborted) { setData(null); setError(errorMessage(e)); } })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [active, username, year]);

  async function inspectItem(kind: Exclude<Tab, 'session-logs'>, id: string) {
    if (!data) return;
    setOpeningId(id); setPreviewError(null);
    try {
      const encoded = encodeURIComponent(data.profile.username);
      if (kind === 'solutions') {
        const res = await api<{ item: PublicSolutionDetail }>(ctx, `/public/profiles/${encoded}/solutions/${id}`);
        setPreview({ kind: 'solution', item: res.item });
      } else if (kind === 'templates') {
        const res = await api<{ item: PublicTemplateDetail }>(ctx, `/public/profiles/${encoded}/templates/${id}`);
        setPreview({ kind: 'template', item: res.item });
      } else {
        const res = await api<{ item: PublicWhiteboardDetail }>(ctx, `/public/profiles/${encoded}/whiteboards/${id}`);
        setPreview({ kind: 'whiteboard', item: res.item });
      }
    } catch (e) {
      setPreviewError(errorMessage(e));
    } finally {
      setOpeningId(null);
    }
  }

  async function copyProfileLink() {
    if (!data) return;
    const url = `${window.location.origin}/u/${encodeURIComponent(data.profile.username)}`;
    try { await navigator.clipboard.writeText(url); ctx.notify('Profile link copied.'); }
    catch { setError('Could not copy link from browser clipboard.'); }
  }

  async function copyCode(code: string) {
    try { await navigator.clipboard.writeText(code); ctx.notify('Code copied to clipboard.'); }
    catch { setPreviewError('Could not copy code to clipboard.'); }
  }

  if (!active) return null;

  const isSelf = Boolean(ctx.session && data && ctx.session.user.id === data.profile.id);

  return (
    <div className="page-content public-profile-page">
      <div className="profile-top-actions">
        <button className="button secondary" onClick={onBack}><ArrowLeft size={15} /> Community</button>
        {data && (
          <div className="actions">
            <button className="button secondary" onClick={() => void copyProfileLink()}><Share2 size={15} /> Copy profile link</button>
            {isSelf && <button className="button secondary" onClick={onEditAccount}><UserRound size={15} /> Manage my account</button>}
          </div>
        )}
      </div>

      <ErrorBox message={error || previewError} />

      {loading && !data ? (
        <div className="panel empty-library"><LoaderCircle className="spin" size={28} /><span>Loading profile…</span></div>
      ) : !data ? (
        <div className="panel empty-library">
          <UserRound size={38} />
          <h2>Profile unavailable</h2>
          <p>{error || 'We could not find this user profile.'}</p>
          <button className="button primary" onClick={onBack}>Browse Community</button>
        </div>
      ) : (
        <>
          <section className="panel profile-banner">
            <Avatar className="large-avatar" userId={data.profile.id} name={data.profile.username} />
            <div className="profile-identity">
              <div className="eyebrow"><span className="tiny-square" /> PUBLIC PROFILE</div>
              <h1>@{data.profile.username}</h1>
              <p className="profile-meta">
                <span><Calendar size={13} /> Member since {new Date(data.profile.created_at).toLocaleDateString()}</span>
                <span><Globe size={13} className="accent" /> {data.solutions.length} solutions · {data.templates.length} templates · {data.whiteboards.length} boards · {(data.posts ?? []).length} posts</span>
              </p>
            </div>
          </section>

          <ActivityHeatmap data={data.heatmap} year={year} onYearChange={setYear} loading={loading} />

          <section className="panel public-items-panel">
            <div className="panel-header public-tabs-header">
              <div className="public-tabs" role="tablist" aria-label="Public items">
                <button role="tab" data-session-action="Solutions" aria-selected={tab === 'solutions'} className={tab === 'solutions' ? 'active' : ''} onClick={() => setTab('solutions')}>
                  <FileCode2 size={15} /> Solutions <span className="count-tag">{data.solutions.length}</span>
                </button>
                <button role="tab" data-session-action="Templates" aria-selected={tab === 'templates'} className={tab === 'templates' ? 'active' : ''} onClick={() => setTab('templates')}>
                  <BookMarked size={15} /> Templates <span className="count-tag">{data.templates.length}</span>
                </button>
                <button role="tab" data-session-action="Whiteboards" aria-selected={tab === 'whiteboards'} className={tab === 'whiteboards' ? 'active' : ''} onClick={() => setTab('whiteboards')}>
                  <PanelsTopLeft size={15} /> Whiteboards <span className="count-tag">{data.whiteboards.length}</span>
                </button>
                <button role="tab" data-session-action="Posts" aria-selected={tab === 'posts'} className={tab === 'posts' ? 'active' : ''} onClick={() => setTab('posts')}>
                  <MessageSquare size={15} /> Posts <span className="count-tag">{(data.posts ?? []).length}</span>
                </button>
                <button role="tab" aria-selected={tab === 'session-logs'} className={tab === 'session-logs' ? 'active' : ''} onClick={() => setTab('session-logs')}>
                  <Download size={15} /> Session logs
                </button>
              </div>
            </div>

            {tab === 'session-logs' && <SessionLogs key={data.profile.id} ctx={ctx} username={data.profile.username}
              isOwner={isSelf} revision={sessionLogRevision} />}

            {tab === 'solutions' && (
              data.solutions.length ? (
                <div className="saved-list">
                  {data.solutions.map(item => (
                    <div className="saved-row" key={item.id}>
                      <div className="saved-file-icon"><FileCode2 size={18} /></div>
                      <button className="saved-title" disabled={openingId === item.id} onClick={() => void inspectItem('solutions', item.id)}>
                        <strong>{item.title}</strong>
                        <span>{languageNames[item.language]} · Updated {new Date(item.updated_at).toLocaleDateString()}</span>
                      </button>
                      <button className="button subtle" disabled={openingId === item.id} onClick={() => void inspectItem('solutions', item.id)}>
                        {openingId === item.id ? <LoaderCircle size={14} className="spin" /> : 'Inspect'}
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="empty-library"><FileCode2 size={30} /><h3>No public solutions</h3><p>@{data.profile.username} has not shared any public solutions yet.</p></div>
              )
            )}

            {tab === 'templates' && (
              data.templates.length ? (
                <div className="saved-list">
                  {data.templates.map(item => (
                    <div className="saved-row" key={item.id}>
                      <div className="saved-file-icon"><BookMarked size={18} /></div>
                      <button className="saved-title" disabled={openingId === item.id} onClick={() => void inspectItem('templates', item.id)}>
                        <strong>{item.title}</strong>
                        <span>{languageNames[item.language]} · {item.category}{item.tags.length ? ` · ${item.tags.map(t => `#${t}`).join(' ')}` : ''}</span>
                      </button>
                      <button className="button subtle" disabled={openingId === item.id} onClick={() => void inspectItem('templates', item.id)}>
                        {openingId === item.id ? <LoaderCircle size={14} className="spin" /> : 'Inspect'}
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="empty-library"><BookMarked size={30} /><h3>No public templates</h3><p>@{data.profile.username} has not shared any public templates yet.</p></div>
              )
            )}

            {tab === 'whiteboards' && (
              data.whiteboards.length ? (
                <div className="saved-list">
                  {data.whiteboards.map(item => (
                    <div className="saved-row" key={item.id}>
                      <div className="saved-file-icon"><PanelsTopLeft size={18} /></div>
                      <button className="saved-title" disabled={openingId === item.id} onClick={() => void inspectItem('whiteboards', item.id)}>
                        <strong>{item.title}</strong>
                        <span>Updated {new Date(item.updated_at).toLocaleString()}</span>
                      </button>
                      <button className="button subtle" disabled={openingId === item.id} onClick={() => void inspectItem('whiteboards', item.id)}>
                        {openingId === item.id ? <LoaderCircle size={14} className="spin" /> : 'Preview'}
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="empty-library"><PanelsTopLeft size={30} /><h3>No public whiteboards</h3><p>@{data.profile.username} has not shared any public whiteboards yet.</p></div>
              )
            )}

            {tab === 'posts' && (
              (data.posts ?? []).length ? (
                <div className="saved-list">
                  {(data.posts ?? []).map(item => (
                    <div className="saved-row" key={item.id}>
                      <div className="saved-file-icon"><MessageSquare size={18} /></div>
                      <button className="saved-title" onClick={() => onOpenPost(item.id)}>
                        <strong>{item.title}</strong>
                        <span>
                          {item.post_type === 'query' ? 'Query' : 'Blog'} · {item.topic}
                          {item.tags.length ? ` · ${item.tags.map(t => `#${t}`).join(' ')}` : ''} · {new Date(item.created_at).toLocaleDateString()}
                        </span>
                      </button>
                      <span className="count-tag forum-stat-pill" title="Upvotes"><ArrowBigUp size={12} /> {item.upvote_count}</span>
                      <span className="count-tag forum-stat-pill" title="Comments"><MessageSquare size={12} /> {item.comment_count}</span>
                      <button className="button subtle" onClick={() => onOpenPost(item.id)}>Open</button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="empty-library"><MessageSquare size={30} /><h3>No forum posts yet</h3><p>@{data.profile.username} has not published any queries or blogs yet.</p></div>
              )
            )}
          </section>
        </>
      )}

      {preview && (
        <Modal title={preview.item.title} wide onClose={() => setPreview(null)}>
          {preview.kind === 'solution' && (
            <div className="public-preview-body">
              <div className="public-preview-meta">
                <span className="tag">{languageNames[preview.item.language]}</span>
                <span className="muted small-text">Updated {new Date(preview.item.updated_at).toLocaleString()}</span>
              </div>
              <Editor code={preview.item.code} language={preview.item.language} height="340px" readOnly label="Public solution source" />
              {preview.item.input.trim() && (
                <div className="public-preview-stdin">
                  <span className="micro-label">SAMPLE INPUT (STDIN)</span>
                  <pre>{preview.item.input}</pre>
                </div>
              )}
              <div className="actions modal-actions public-preview-actions">
                <button className="button secondary" onClick={() => void copyCode(preview.item.code)}><Copy size={15} /> Copy code</button>
                <button className="button secondary" onClick={() => download(`${preview.item.title}.${extensions[preview.item.language]}`, preview.item.code)}><Download size={15} /> Download</button>
                <button className="button primary" onClick={() => {
                  const s = preview.item;
                  setPreview(null);
                  onOpenSolution({ title: s.title, language: s.language, code: s.code, input: s.input, is_public: true });
                }}>
                  <Code2 size={15} /> Open copy in IDE
                </button>
              </div>
            </div>
          )}

          {preview.kind === 'template' && (
            <div className="public-preview-body">
              <div className="public-preview-meta">
                <span className="tag">{languageNames[preview.item.language]}</span>
                <span className="vault-category">{preview.item.category}</span>
                {preview.item.tags.map(t => <span key={t} className="vault-tag">#{t}</span>)}
              </div>
              {preview.item.description && <p className="muted small-text">{preview.item.description}</p>}
              <Editor code={preview.item.code} language={preview.item.language} height="340px" readOnly label="Public template source" />
              <div className="actions modal-actions public-preview-actions">
                <button className="button secondary" onClick={() => void copyCode(preview.item.code)}><Copy size={15} /> Copy code</button>
                <button className="button secondary" onClick={() => download(`${preview.item.title}.${extensions[preview.item.language]}`, preview.item.code)}><Download size={15} /> Download</button>
                <button className="button secondary" onClick={() => {
                  const t = preview.item;
                  setPreview(null);
                  onOpenTemplateInIDE({ title: t.title, language: t.language, code: t.code });
                }}>
                  <Code2 size={15} /> Open in IDE
                </button>
                <button className="button primary" onClick={() => {
                  const t = preview.item;
                  setPreview(null);
                  onSaveTemplateToVault({ title: t.title, language: t.language, code: t.code, description: t.description, category: t.category, tags: t.tags });
                }}>
                  <BookMarked size={15} /> Save copy to Vault
                </button>
              </div>
            </div>
          )}

          {preview.kind === 'whiteboard' && (
            <div className="public-preview-body">
              <div className="public-preview-meta">
                <span className="tag purple">{preview.item.document.elements.length} ELEMENTS</span>
                <span className="muted small-text">Updated {new Date(preview.item.updated_at).toLocaleString()}</span>
              </div>
              <BoardPreview document={preview.item.document} label={`Whiteboard ${preview.item.title}`} />
              <div className="actions modal-actions public-preview-actions">
                <button className="button secondary" onClick={() => {
                  const svg = serializeSvg(preview.item.document, themeColor('--wb-bg'));
                  download(`${preview.item.title.replace(/[^a-z0-9_-]/gi, '_') || 'whiteboard'}.svg`, svg, 'image/svg+xml');
                }}>
                  <Download size={15} /> Export SVG
                </button>
                <button className="button secondary" onClick={() => {
                  download(`${preview.item.title.replace(/[^a-z0-9_-]/gi, '_') || 'whiteboard'}.json`, JSON.stringify({ format: 'algoworkbench-whiteboard', title: preview.item.title, document: preview.item.document }, null, 2), 'application/json');
                }}>
                  <Download size={15} /> Export JSON
                </button>
                <button className="button primary" onClick={() => {
                  const b = preview.item;
                  setPreview(null);
                  onOpenWhiteboard({ title: b.title, document: b.document });
                }}>
                  <PanelsTopLeft size={15} /> Open copy in Whiteboard
                </button>
              </div>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
