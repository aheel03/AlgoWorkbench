import { Avatar, makeThumbnail } from './Avatar';
import { useEffect, useState } from 'react';
import { FileCode2, FolderOpen, Trash2, LogOut, UserRound, ShieldCheck, LoaderCircle, FlaskConical, RefreshCw, ExternalLink, Share2, Users } from 'lucide-react';
import { api, errorMessage, languageNames } from './lib';
import { ErrorBox, Modal, VisibilityToggle } from './components';
import { ActivityHeatmap } from './Heatmap';
import type { AppContext, HeatmapData, HistoryItem, PublicProfile, Solution, SolutionItem, StressConfig, StressJob } from './types';

export function Library({ ctx, refresh, onOpen, onHistory }: { ctx: AppContext; refresh: number; onOpen: (s: Solution) => void; onHistory: (r: { config: StressConfig; result: StressJob }) => void }) {
  const [solutions, setSolutions] = useState<SolutionItem[]>([]); const [history, setHistory] = useState<HistoryItem[]>([]);
  const [error, setError] = useState<string | null>(null); const [loading, setLoading] = useState(false); const [pendingDelete, setPendingDelete] = useState<string | null>(null); const [working, setWorking] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  async function load() {
    if (!ctx.session) return; setLoading(true); setError(null);
    const results = await Promise.allSettled([api<SolutionItem[]>(ctx, '/solutions'), api<HistoryItem[]>(ctx, '/history')]);
    if (results[0].status === 'fulfilled') setSolutions(results[0].value);
    if (results[1].status === 'fulfilled') setHistory(results[1].value);
    const rejected = results.find(r => r.status === 'rejected'); if (rejected?.status === 'rejected') setError(errorMessage(rejected.reason));
    setLoading(false);
  }
  useEffect(() => { void load(); }, [refresh, ctx.session?.user.id]);

  async function open(id: string, isHistory = false) {
    setWorking(true); setError(null);
    try { if (isHistory) onHistory(await api(ctx, `/history/${id}`)); else onOpen(await api(ctx, `/solutions/${id}`)); }
    catch (e) { setError(errorMessage(e)); } finally { setWorking(false); }
  }
  async function toggleVisibility(item: SolutionItem) {
    if (!item.id || togglingId) return;
    setTogglingId(item.id); setError(null);
    try {
      const updated = await api<SolutionItem>(ctx, `/solutions/${item.id}/visibility`, { method: 'PATCH', body: JSON.stringify({ is_public: !(item.is_public ?? true) }) });
      setSolutions(items => items.map(s => s.id === item.id ? { ...s, is_public: updated.is_public } : s));
      ctx.notify(`${item.title} is now ${updated.is_public ? 'public' : 'private'}.`);
    } catch (e) { setError(errorMessage(e)); }
    finally { setTogglingId(null); }
  }
  async function remove() {
    setWorking(true);
    try { await api(ctx, `/solutions/${pendingDelete}`, { method: 'DELETE' }); setPendingDelete(null); await load(); ctx.notify('Solution deleted.'); }
    catch (e) { setError(errorMessage(e)); } finally { setWorking(false); }
  }
  return <div className="page-content"><div className="page-heading"><div><div className="eyebrow"><span className="tiny-square" /> YOUR COLLECTION</div></div><button className="button secondary" onClick={() => void load()} disabled={loading || !ctx.session}><RefreshCw size={15} className={loading ? 'spin' : ''} /> Refresh</button></div><ErrorBox message={error} />
    {!ctx.session ? <div className="panel empty-library"><FolderOpen size={38} /><h2>Sign in to view saved solutions</h2><p>Create an account to save solutions and experiments across devices.</p><button className="button primary" onClick={ctx.requireAuth}>Create your account</button></div> : <>
      <section className="panel"><div className="panel-header"><h2><FolderOpen size={17} /> Saved solutions</h2><span className="count-tag">{solutions.length}</span></div>{loading ? <div className="empty-library"><LoaderCircle className="spin" /></div> : solutions.length ? <div className="saved-list">{solutions.map(s => <div className="saved-row" key={s.id}><div className="saved-file-icon"><FileCode2 size={20} /></div><button className="saved-title" disabled={working} onClick={() => void open(s.id!)}><strong>{s.title}</strong><span>{languageNames[s.language]} · {s.updated_at && new Date(s.updated_at).toLocaleDateString()}</span></button><VisibilityToggle compact isPublic={s.is_public ?? true} disabled={togglingId === s.id} itemName={s.title} onToggle={() => void toggleVisibility(s)} /><button className="button subtle" disabled={working} onClick={() => void open(s.id!)}>Open in IDE</button><button className="icon-button danger-hover" aria-label={`Delete ${s.title}`} onClick={() => setPendingDelete(s.id!)}><Trash2 size={16} /></button></div>)}</div> : <div className="empty-library"><FileCode2 size={32} /><h3>No saved solutions</h3><p>Save a solution from the IDE and it will appear here.</p></div>}</section>
      <section className="panel history-panel"><div className="panel-header"><h2><FlaskConical size={17} /> Saved stress tests</h2><span className="count-tag">{history.length}</span></div>{history.length ? history.map(h => <div className="saved-row" key={h.id}><FlaskConical size={20} className="purple-text" /><button className="saved-title" disabled={working} onClick={() => void open(h.id, true)}><strong>Seed {h.result.seed} · {h.result.completed}/{h.result.total} cases</strong><span>{new Date(h.created_at).toLocaleString()}</span></button><span className={`tag ${h.result.status === 'passed' ? '' : 'warning'}`}>{h.result.status.toUpperCase()}</span></div>) : <div className="empty-library"><p>Save a completed run in the Stress Lab to keep its configuration and results.</p></div>}</section>
    </>}
    {pendingDelete && <Modal title="Delete this solution?" onClose={() => setPendingDelete(null)}><p className="muted">This permanently removes the solution from your account.</p><div className="actions modal-actions"><button className="button secondary" onClick={() => setPendingDelete(null)}>Keep solution</button><button className="button danger" disabled={working} onClick={() => void remove()}>{working ? 'Deleting…' : 'Delete solution'}</button></div></Modal>}
  </div>;
}

export function Account({ ctx, onPictureSaved, onOpenPublicProfile, onOpenCommunity }: {
  ctx: AppContext; onPictureSaved: () => void; onOpenPublicProfile: (username: string) => void; onOpenCommunity: () => void;
}) {
  const [username, setUsername] = useState(ctx.session?.user.user_metadata.username || '');
  const [savedUsername, setSavedUsername] = useState(ctx.session?.user.user_metadata.username || '');
  const [heatmap, setHeatmap] = useState<HeatmapData | null>(null);
  const [uploading, setUploading] = useState(false);
  const [year, setYear] = useState<number | null>(null);
  const [heatmapLoading, setHeatmapLoading] = useState(false);
  const [heatmapError, setHeatmapError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!ctx.session) return;
    const controller = new AbortController();
    const tzOffset = -new Date().getTimezoneOffset();
    const query = new URLSearchParams({ tzOffset: String(tzOffset) });
    if (year !== null) query.set('year', String(year));
    setHeatmapLoading(true); setHeatmapError(null);
    void api<{ profile: PublicProfile; heatmap: HeatmapData }>(ctx, `/account/heatmap?${query}`, { signal: controller.signal })
      .then(res => {
        if (controller.signal.aborted) return;
        setHeatmap(res.heatmap);
        if (res.profile?.username) { setUsername(res.profile.username); setSavedUsername(res.profile.username); }
      })
      .catch(e => {
        if (controller.signal.aborted) return;
        setHeatmapError(errorMessage(e));
        void api<PublicProfile | null>(ctx, '/profile').then(p => { if (p) { setUsername(p.username); setSavedUsername(p.username); } }).catch(() => {});
      })
      .finally(() => { if (!controller.signal.aborted) setHeatmapLoading(false); });
    return () => controller.abort();
  }, [ctx.session?.user.id, year]);

  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      const updated = await api<PublicProfile>(ctx, '/profile', { method: 'PATCH', body: JSON.stringify({ username }) });
      const { error } = await ctx.client!.auth.updateUser({ data: { username: updated.username } });
      if (error) throw error;
      setSavedUsername(updated.username);
      setUsername(updated.username);
      ctx.notify('Profile updated.');
    }
    catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  }

  async function uploadPicture(file: File) {
    const session = ctx.session;
    if (!session) return;
    setUploading(true);
    setError(null);
    try {
      const jpeg = await makeThumbnail(file);
      await api(ctx, '/profile/picture', {
        method: 'PUT', headers: { Authorization: `Bearer ${session.access_token}` }, body: JSON.stringify({ jpeg }),
      });
      onPictureSaved();
      ctx.notify('Profile picture updated.');
    } catch (e) { setError(errorMessage(e)); }
    finally { setUploading(false); }
  }

  async function copyProfileLink() {
    if (!savedUsername) return;
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/u/${encodeURIComponent(savedUsername)}`);
      ctx.notify('Public profile link copied.');
    } catch { setError('Could not copy link from browser clipboard.'); }
  }

  return <div className="page-content">
    <div className="page-heading">
      <div><div className="eyebrow"><span className="tiny-square" /> PROFILE</div><h1>Account</h1><p>Manage your profile, activity heatmap, and public presence.</p></div>
      <div className="account-header-actions">
        <button className="button secondary" onClick={onOpenCommunity}><Users size={15} /> Community</button>
        {ctx.session && savedUsername && <>
          <button className="button secondary" onClick={() => void copyProfileLink()}><Share2 size={15} /> Copy profile link</button>
          <button className="button primary" onClick={() => onOpenPublicProfile(savedUsername)}><ExternalLink size={15} /> View public profile</button>
        </>}
      </div>
    </div>

    {ctx.session ? (
      <div className="account-stack">
        <ErrorBox message={heatmapError} />
        <ActivityHeatmap data={heatmap} year={year} onYearChange={setYear} loading={heatmapLoading} />
        <section className="panel account-panel">
          <div className="panel-header"><h2><UserRound size={17} /> Account details</h2><span className="tag"><ShieldCheck size={13} /> VERIFIED SESSION</span></div>
          <form className="form-stack account-form" onSubmit={e => void save(e)}>
            <Avatar className="large-avatar" userId={ctx.session.user.id} name={String(username || ctx.session.user.email || '?')} />
            <label>Profile picture
              <input type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading} aria-describedby="picture-help" onChange={e => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                if (file) void uploadPicture(file);
              }} />
            </label>
            <p className="muted small-text" id="picture-help" role="status">{uploading ? 'Uploading picture...' : 'JPEG, PNG, or WebP up to 5 MB. Your picture is public and saves immediately.'}</p>
            <label>Username<input value={username} minLength={3} maxLength={24} pattern="[a-zA-Z0-9_]+" required onChange={e => setUsername(e.target.value)} /></label>
            <label>Email address<input value={ctx.session.user.email || ''} readOnly className="readonly" /></label>
            <p className="muted small-text">Member since {new Date(ctx.session.user.created_at).toLocaleDateString()}. Your password and sessions are managed securely by Supabase.</p>
            <ErrorBox message={error} />
            <div className="actions">
              <button className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
              <button type="button" className="button secondary" onClick={async () => { const { error } = await ctx.client!.auth.signOut(); if (error) setError(error.message); else ctx.notify('Signed out. See you next time.'); }}><LogOut size={15} /> Sign out</button>
            </div>
          </form>
        </section>
      </div>
    ) : (
      <div className="panel empty-library"><UserRound size={38} /><h2>Sign in to view your account</h2><p>Create an account to make this workspace yours.</p><button className="button primary" onClick={ctx.requireAuth}>Create account</button></div>
    )}
  </div>;
}
