import { Avatar, PictureRevision } from './Avatar';
import { useCallback, useEffect, useState, type MouseEvent } from 'react';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { Terminal, FlaskConical, FolderOpen, UserRound, ChevronRight, PanelLeftClose, PanelLeftOpen, BookOpen, X, Check, Sun, Moon, PanelsTopLeft, BookMarked, ExternalLink, Users, Share2, Workflow, MessageSquare, Wrench } from 'lucide-react';
import { emptyDocument, type BoardDocument } from '../shared/whiteboard.js';
import { Auth } from './Auth';
import { IDE } from './IDE';
import { Stress } from './Stress';
import { Account, Library } from './Account';
import { Modal } from './components';
import { Whiteboard } from './Whiteboard';
import { GraphEditor } from './GraphEditor';
import { Visualizer } from './Visualizer';
import { useTheme } from './theme';
import { TemplateVault, type TemplateSource } from './TemplateVault';
import { Community } from './Community';
import { PublicProfile } from './PublicProfile';
import { Forum } from './Forum';
import { initialSolution, starters, useDraft } from './lib';
import type { AppConfig, AppContext, Language, Solution, StressConfig, StressJob } from './types';

import { ContestTool, contestTools } from './ContestTools';

type Page = typeof contestTools[number]['id'] | 'ide' | 'stress' | 'whiteboard' | 'tools' | 'graph' | 'visualizer' | 'templates' | 'library' | 'community' | 'forum' | 'profile' | 'account';
const pagePaths: Record<Exclude<Page, 'profile'>, string> = {
  ide: '/', stress: '/stress', whiteboard: '/whiteboard', tools: '/tools', graph: '/tools/graph', visualizer: '/tools/visualizer', templates: '/templates',
  library: '/solutions', community: '/community', forum: '/forum', account: '/account',
  formulas: '/tools/formulas', 'ncr-mod': '/tools/ncr-mod', 'binary-exponentiation': '/tools/binary-exponentiation',
  'time-complexity': '/tools/time-complexity', 'prime-checker': '/tools/prime-checker', calculator: '/tools/calculator',
};

function locationState(): { page: Page; profileUsername: string; postId: string } {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const profileMatch = path.match(/^\/u\/([^/]+)$/i);
  if (profileMatch) {
    try { return { page: 'profile', profileUsername: decodeURIComponent(profileMatch[1]), postId: '' }; }
    catch { return { page: 'community', profileUsername: '', postId: '' }; }
  }
  const forumMatch = path.match(/^\/forum\/([^/]+)$/i);
  if (forumMatch) {
    try { return { page: 'forum', profileUsername: '', postId: decodeURIComponent(forumMatch[1]) }; }
    catch { return { page: 'forum', profileUsername: '', postId: '' }; }
  }
  if (path === '/graph' || path === '/visualizer') {
    return { page: path === '/graph' ? 'graph' : 'visualizer', profileUsername: '', postId: '' };
  }
  const found = Object.entries(pagePaths).find(([, p]) => p === path)?.[0] as Exclude<Page, 'profile'> | undefined;
  return { page: found || 'ide', profileUsername: '', postId: '' };
}

const subtools = [
  { id: 'graph', label: 'Graph Editor', icon: Share2 },
  { id: 'visualizer', label: 'Algo Visualizer', icon: Workflow },
  ...contestTools,
] as const;

const nav = [
  { id: 'ide', label: 'Online IDE', icon: Terminal, shortcut: '01' },
  { id: 'stress', label: 'Stress Lab', icon: FlaskConical, shortcut: '02' },
  { id: 'whiteboard', label: 'Whiteboard', icon: PanelsTopLeft, shortcut: '03' },
  { id: 'tools', label: 'Tools', icon: Wrench, shortcut: '04' },
  { id: 'templates', label: 'Template Vault', icon: BookMarked, shortcut: '05' },
  { id: 'library', label: 'My solutions', icon: FolderOpen, shortcut: '06' },
  { id: 'community', label: 'Community', icon: Users, shortcut: '07' },
  { id: 'forum', label: 'Forum', icon: MessageSquare, shortcut: '08' },
] as const;

type PendingIDE = { title: string; language: Language; code: string; input?: string; is_public?: boolean; message: string; confirmLabel: string };

function Workbench({ ctx }: { ctx: AppContext }) {
  const { theme, toggleTheme } = useTheme();
  const [loc, setLoc] = useState(locationState);
  const [pictureVersion, setPictureVersion] = useState(0);
  const page = loc.page;
  const profileUsername = loc.profileUsername;
  const postId = loc.postId;
  const [collapsed, setCollapsed] = useState(false); const [help, setHelp] = useState(false);
  const [solution, setSolution] = useDraft<Solution>(`awb-ide-${ctx.owner}`, initialSolution); const [refresh, setRefresh] = useState(0);
  const [restored, setRestored] = useState<{ config: StressConfig; result: StressJob } | null>(null);
  const clearRestored = useCallback(() => setRestored(null), []);
  const [incomingTemplate, setIncomingTemplate] = useState<TemplateSource | null>(null);
  const [incomingBoard, setIncomingBoard] = useState<{ title: string; document: BoardDocument } | null>(null);
  const [pendingIDE, setPendingIDE] = useState<PendingIDE | null>(null);
  const clearIncomingTemplate = useCallback(() => setIncomingTemplate(null), []);
  const clearIncomingBoard = useCallback(() => setIncomingBoard(null), []);

  const navigate = useCallback((next: Page, param = '') => {
    const targetPath = next === 'profile'
      ? `/u/${encodeURIComponent(param)}`
      : next === 'forum' && param
        ? `/forum/${encodeURIComponent(param)}`
        : pagePaths[next];
    setLoc({
      page: next,
      profileUsername: next === 'profile' ? param : '',
      postId: next === 'forum' ? param : '',
    });
    if (window.location.pathname !== targetPath) window.history.pushState(null, '', targetPath);
  }, []);

  useEffect(() => {
    const popstate = () => setLoc(locationState());
    window.addEventListener('popstate', popstate);
    return () => window.removeEventListener('popstate', popstate);
  }, []);

  function openInIDE(next: { title: string; language: Language; code: string; input?: string; is_public?: boolean }, message: string, confirmLabel = 'Open template') {
    if (solution.code.trim() && solution.code !== starters[solution.language] && (solution.code !== next.code || solution.language !== next.language)) {
      setPendingIDE({ ...next, message, confirmLabel });
      return;
    }
    confirmOpenInIDE({ ...next, message, confirmLabel });
  }
  function confirmOpenInIDE(next: PendingIDE) {
    setSolution({ title: next.title, language: next.language, code: next.code, input: next.input ?? solution.input, is_public: next.is_public ?? true });
    navigate('ide'); setPendingIDE(null); ctx.notify(next.message);
  }

  const name = ctx.session?.user.user_metadata.username || ctx.session?.user.email?.split('@')[0] || 'Guest programmer';
  const subtool = subtools.find(tool => tool.id === page);
  const contestTool = contestTools.find(tool => tool.id === page);
  function followToolLink(event: MouseEvent<HTMLAnchorElement>, target: 'tools' | typeof subtools[number]['id']) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    navigate(target);
  }
  const breadcrumb = page === 'account'
    ? 'My account'
    : page === 'profile'
      ? `@${profileUsername}`
      : page === 'forum' && postId
        ? 'Forum post'
        : subtool?.label ?? nav.find(n => n.id === page)?.label;

  return <PictureRevision.Provider value={{ userId: ctx.owner, version: pictureVersion }}><div className={`app-shell ${collapsed ? 'sidebar-collapsed' : ''}`}>
    <aside className="sidebar"><a className="brand" href="/" onClick={e => { e.preventDefault(); navigate('ide'); }} aria-label="AlgoWorkbench home"><span className="brand-mark"><span /> <i /></span><div>algo<span>workbench<span className="brand-period">_</span></span></div></a>
      <div className="workspace-name"><span className="workspace-avatar">W</span><div><strong>Personal workspace</strong><span>Code, test, and diagram</span></div><ChevronRight size={15} /></div>
      <div className="nav-heading">THE WORKBENCH</div><nav aria-label="Main navigation">{nav.map(item => <button key={item.id} onClick={() => navigate(item.id)} className={`nav-item ${page === item.id || (item.id === 'tools' && subtool) || (page === 'profile' && item.id === 'community') ? 'active' : ''}`} aria-current={page === item.id ? 'page' : item.id === 'tools' && subtool ? 'location' : undefined}><item.icon size={19} /><span>{item.label}</span><span className="nav-shortcut">{item.shortcut}</span></button>)}</nav>
      <div className="sidebar-shortcuts"><div className="nav-heading">SHORTCUTS</div><p><kbd>Ctrl</kbd> + <kbd>Enter</kbd><span>Run code</span></p><p><kbd>Ctrl</kbd> + <kbd>S</kbd><span>Save work</span></p></div>
      <div className="sidebar-bottom"><button className={`nav-item ${page === 'account' ? 'active' : ''}`} onClick={() => navigate('account')}><UserRound size={18} /><span>My account</span></button><button className="nav-item" onClick={() => setHelp(true)}><BookOpen size={18} /><span>Quick start guide</span><ExternalLink size={13} className="muted" /></button><div className="sidebar-version"><span className="status-dot" /> WORKSPACE<span>v1.0</span></div></div>
    </aside>
    <div className="main-shell"><header className="topbar"><div className="breadcrumbs"><button className="icon-button sidebar-toggle" aria-label={collapsed ? 'Show sidebar' : 'Hide sidebar'} onClick={() => setCollapsed(!collapsed)}>{collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}</button><span>Workspace</span><ChevronRight size={13} />{subtool && <><a href={pagePaths.tools} onClick={e => followToolLink(e, 'tools')}>Tools</a><ChevronRight size={13} /></>}<strong>{breadcrumb}</strong></div><div className="topbar-right"><button className="button secondary theme-toggle" onClick={toggleTheme} aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} aria-pressed={theme === 'light'} title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}>{theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}<span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span></button>{ctx.session ? <button className="profile-button" onClick={() => navigate('account')}><Avatar className="avatar" userId={ctx.session.user.id} name={name} /><span>{name}</span></button> : <button className="button top-signin" onClick={ctx.requireAuth}><UserRound size={15} /> Sign in <span className="muted">/</span> Sign up</button>}</div></header>
      <main>
        <div hidden={page !== 'ide'}><IDE ctx={ctx} active={page === 'ide'} solution={solution} setSolution={setSolution} onSaveTemplate={() => { if (!ctx.requireAuth()) return; setIncomingTemplate({ title: solution.title, language: solution.language, code: solution.code }); navigate('templates'); }} onSaved={() => setRefresh(r => r + 1)} /></div>
        <Stress ctx={ctx} active={page === 'stress'} restored={restored} onRestored={clearRestored} />
        <Whiteboard ctx={ctx} active={page === 'whiteboard'} incoming={incomingBoard} onIncomingHandled={clearIncomingBoard} />
        {page === 'tools' && <section className="page-content">
          <div className="page-heading"><h1>Tools</h1></div>
          <nav className="tools-list" aria-label="Tools">{subtools.map(tool =>
            <a key={tool.id} className="panel tool-link" href={pagePaths[tool.id]} onClick={e => followToolLink(e, tool.id)}>
              <tool.icon size={20} className="accent" /><strong>{tool.label}</strong><ChevronRight size={16} />
            </a>
          )}</nav>
        </section>}
        {contestTool && <ContestTool key={contestTool.id} tool={contestTool} />}
        <GraphEditor ctx={ctx} active={page === 'graph'} onSendToWhiteboard={payload => { setIncomingBoard({ title: payload.title, document: { ...emptyDocument(), elements: payload.elements } }); navigate('whiteboard'); ctx.notify('Graph opened in Whiteboard.'); }} />
        <Visualizer ctx={ctx} active={page === 'visualizer'} />
        <TemplateVault ctx={ctx} active={page === 'templates'} incoming={incomingTemplate} onIncomingHandled={clearIncomingTemplate} onOpen={source => openInIDE(source, 'Template opened in the IDE.')} />
        {page === 'library' && <Library ctx={ctx} refresh={refresh} onOpen={s => { setSolution(s); navigate('ide'); ctx.notify('Solution opened.'); }} onHistory={r => { setRestored(r); navigate('stress'); }} />}
        <Community ctx={ctx} active={page === 'community'} onOpenProfile={username => navigate('profile', username)} />
        <Forum
          ctx={ctx}
          active={page === 'forum'}
          postId={postId}
          onOpenPost={id => navigate('forum', id)}
          onBackToForum={() => navigate('forum')}
          onOpenProfile={username => navigate('profile', username)}
        />
        <PublicProfile
          ctx={ctx}
          username={profileUsername}
          active={page === 'profile'}
          onBack={() => navigate('community')}
          onEditAccount={() => navigate('account')}
          onOpenSolution={s => openInIDE(s, 'Public solution copied to the IDE.', 'Open solution')}
          onOpenTemplateInIDE={source => openInIDE(source, 'Template copied to the IDE.', 'Open template')}
          onSaveTemplateToVault={source => { if (!ctx.requireAuth()) return; setIncomingTemplate(source); navigate('templates'); }}
          onOpenWhiteboard={board => { setIncomingBoard(board); navigate('whiteboard'); ctx.notify('Whiteboard copied to your workspace.'); }}
          onOpenPost={id => navigate('forum', id)}
        />
        {page === 'account' && <Account ctx={ctx} onPictureSaved={() => setPictureVersion(v => v + 1)} onOpenPublicProfile={username => navigate('profile', username)} onOpenCommunity={() => navigate('community')} />}
      </main>
      <footer className="site-footer"><span><span className="brand-mini">&gt;_</span> Competitive programming workspace.</span><span>AlgoWorkbench <span className="accent">✦</span></span></footer>
    </div>
    {pendingIDE && <Modal title="Replace IDE code?" onClose={() => setPendingIDE(null)}><p className="muted">The current IDE code will be replaced. Save or export it first if you need a copy.</p><div className="actions modal-actions"><button className="button secondary" onClick={() => setPendingIDE(null)}>Keep current code</button><button className="button primary" onClick={() => confirmOpenInIDE(pendingIDE)}>{pendingIDE.confirmLabel}</button></div></Modal>}
    {help && <Modal title="Quick start guide" wide onClose={() => setHelp(false)}><div className="guide"><div><Terminal className="accent" /><h3>Online IDE</h3><p>Choose a language, write your solution, and add standard input. Press <kbd>Ctrl</kbd> + <kbd>Enter</kbd> to run. Sign in first to use the compiler.</p></div><div><FlaskConical className="purple-text" /><h3>Stress testing</h3><p>Put a trusted brute-force solution beside your optimized one. Configure an array or pair generator, or write your own. The lab stops at the first failure.</p></div><div><FolderOpen className="accent" /><h3>Saved work, templates & visibility</h3><p>Save solutions to your account with <kbd>Ctrl</kbd> + <kbd>S</kbd>. Saved code, templates, and whiteboards are public by default unless you mark them private.</p></div><div><Users className="purple-text" /><h3>Community & activity heatmap</h3><p>Every run, code save, and whiteboard save updates your GitHub-style heatmap. Browse Community to inspect other programmers’ heatmaps and public work.</p></div><div><PanelsTopLeft className="accent" /><h3>Whiteboard &amp; Graph Editor</h3><p>Draw with the pen, shapes, arrows, and text on the Whiteboard, or open <strong>Graph Editor</strong> to render undirected, directed, and <code>flow/cap</code> graphs with live gravity physics, then export SVG/PNG or send them to the Whiteboard.</p></div><div><Workflow className="purple-text" /><h3>Algorithm Visualizer</h3><p>Open <strong>Algorithm Visualizer</strong> (<code>/tools/visualizer</code>) to watch DFS, BFS, Dijkstra, BST operations, small-to-large merging, and centroid decomposition run step by step on your own input. Use <kbd>←</kbd> <kbd>→</kbd> to step.</p></div></div></Modal>}
  </div></PictureRevision.Provider>;
}

export default function App() {
  const [config, setConfig] = useState<AppConfig | null>(null); const [client, setClient] = useState<SupabaseClient | null>(null); const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false); const [loadError, setLoadError] = useState(''); const [authOpen, setAuthOpen] = useState(false); const [toast, setToast] = useState('');
  useEffect(() => {
    let alive = true; let unsubscribe: (() => void) | undefined;
    void (async () => {
      try {
        const response = await fetch('/api/config');
        if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('The backend API is not responding correctly. Check the deployment routing and server logs.');
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || 'The backend API is unavailable. Check the deployment settings and try again.');
        const data = body as AppConfig;
        if (!data.supabaseUrl || !data.supabasePublishableKey || !Array.isArray(data.languages)) throw new Error('The backend configuration is incomplete. Check the server environment variables and redeploy.');
        if (!alive) return; setConfig(data);
        if (data.supabaseUrl && data.supabasePublishableKey) {
          const supabase = createClient(data.supabaseUrl, data.supabasePublishableKey); setClient(supabase);
          const { data: listener } = supabase.auth.onAuthStateChange((event, current) => {
            if (!alive) return;
            // Keep the work a guest just wrote when they sign in to run it.
            if (event === 'SIGNED_IN' && current) {
              for (const feature of ['ide', 'stress', 'whiteboard', 'graph', 'visualizer']) {
                try {
                  const target = `awb-${feature}-${current.user.id}`;
                  const guest = localStorage.getItem(`awb-${feature}-guest`);
                  if (guest && !localStorage.getItem(target)) localStorage.setItem(target, guest);
                } catch { /* Authentication still works if browser storage is unavailable. */ }
              }
            }
            setSession(current); setAuthReady(true);
          });
          unsubscribe = () => listener.subscription.unsubscribe();
          const { data: current } = await supabase.auth.getSession(); if (alive) { setSession(current.session); setAuthReady(true); }
        } else setAuthReady(true);
      } catch (e) { if (alive) setLoadError(e instanceof Error ? e.message : 'Could not connect to the API server.'); }
    })();
    return () => { alive = false; unsubscribe?.(); };
  }, []);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(''), 4500); return () => clearTimeout(timer); }, [toast]);
  const notify = useCallback((message: string) => setToast(message), []);
  const closeAuth = useCallback(() => setAuthOpen(false), []);
  if (loadError) return <div className="boot-screen"><span className="boot-logo">&gt;_</span><h1>Unable to load workspace</h1><p>{loadError}</p><button className="button primary" onClick={() => location.reload()}>Try again</button></div>;
  if (!config || !authReady) return <div className="boot-screen"><span className="boot-logo">&gt;_</span><p>Setting up your workbench…</p></div>;
  const ctx: AppContext = { client, config, session, owner: session?.user.id || 'guest', requireAuth: () => { if (session) return true; setAuthOpen(true); return false; }, notify };
  return <><Workbench key={ctx.owner} ctx={ctx} />{authOpen && <Auth ctx={ctx} onClose={closeAuth} />}{toast && <div className="toast" role="status"><Check size={17} />{toast}<button className="icon-button" aria-label="Dismiss notification" onClick={() => setToast('')}><X size={15} /></button></div>}</>;
}
