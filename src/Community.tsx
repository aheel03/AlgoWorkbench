import { Avatar } from './Avatar';
import { useEffect, useState } from 'react';
import { Users, Search, RefreshCw, LoaderCircle, ChevronLeft, ChevronRight, FileCode2, BookMarked, PanelsTopLeft, Activity, ArrowRight, MessageSquare } from 'lucide-react';
import { ErrorBox } from './components';
import { api, errorMessage } from './lib';
import type { AppContext, PublicProfilesPage } from './types';
import './community.css';

const emptyPage: PublicProfilesPage = { items: [], total: 0, page: 1, pageSize: 18, hasMore: false };

export function Community({ ctx, active, onOpenProfile }: {
  ctx: AppContext; active: boolean; onOpenProfile: (username: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [results, setResults] = useState<PublicProfilesPage>(emptyPage);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ page: String(page), pageSize: '18' });
    if (debouncedSearch) query.set('search', debouncedSearch);
    setLoading(true); setError(null);
    void api<PublicProfilesPage>(ctx, `/public/profiles?${query}`, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setResults(data); })
      .catch(e => { if (!controller.signal.aborted) setError(errorMessage(e)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [active, debouncedSearch, page, refresh]);

  return (
    <div className="page-content community-page" hidden={!active}>
      <div className="page-heading">
        <div>
          <div className="eyebrow"><span className="tiny-square" /> COMMUNITY</div>
          <h1>Developer profiles</h1>
          <p>Explore public solutions, reusable templates, whiteboards, and activity heatmaps.</p>
        </div>
        <button className="button secondary" disabled={loading} onClick={() => setRefresh(r => r + 1)}>
          <RefreshCw size={15} className={loading ? 'spin' : ''} /> Refresh
        </button>
      </div>

      <div className="community-toolbar">
        <label className="vault-search">
          <Search size={17} />
          <input
            aria-label="Search profiles by username"
            placeholder="Search by username…"
            maxLength={50}
            value={search}
            onChange={e => { setSearch(e.target.value); setPage(1); }}
          />
        </label>
        <span className="count-tag">{results.total} {results.total === 1 ? 'profile' : 'profiles'}</span>
      </div>

      <ErrorBox message={error} />

      {loading ? (
        <div className="panel empty-library"><LoaderCircle className="spin" size={26} /><span>Loading profiles…</span></div>
      ) : !results.items.length ? (
        <div className="panel empty-library">
          <Users size={36} />
          <h3>{debouncedSearch ? 'No matching profiles' : 'No public profiles yet'}</h3>
          <p>{debouncedSearch ? 'Check the username spelling or clear the search.' : 'Profiles appear here as users create accounts and share work.'}</p>
          {debouncedSearch && <button className="button secondary" onClick={() => { setSearch(''); setPage(1); }}>Clear search</button>}
        </div>
      ) : (
        <>
          <div className="community-grid">
            {results.items.map(item => (
              <button
                key={item.id}
                type="button"
                className="panel community-card"
                onClick={() => onOpenProfile(item.username)}
              >
                <div className="community-card-top">
                  <Avatar className="avatar large" userId={item.id} name={item.username} />
                  <div className="community-card-id">
                    <strong>@{item.username}</strong>
                    <span>Joined {new Date(item.created_at).toLocaleDateString()}</span>
                  </div>
                  <ArrowRight size={15} className="muted community-arrow" />
                </div>
                <div className="community-card-stats">
                  <span><Activity size={13} className="accent" /> {item.stats.recentActivity} active</span>
                  <span><MessageSquare size={13} className="accent" /> {item.stats.publicPosts ?? 0} posts</span>
                  <span><FileCode2 size={13} /> {item.stats.publicSolutions} solutions</span>
                  <span><BookMarked size={13} /> {item.stats.publicTemplates} templates</span>
                  <span><PanelsTopLeft size={13} className="purple-text" /> {item.stats.publicWhiteboards} boards</span>
                </div>
              </button>
            ))}
          </div>

          <div className="community-pagination panel">
            <button className="icon-button" aria-label="Previous profiles page" disabled={page <= 1 || loading} onClick={() => setPage(p => p - 1)}>
              <ChevronLeft size={18} />
            </button>
            <span>Page {page} of {Math.max(1, Math.ceil(results.total / results.pageSize))}</span>
            <button className="icon-button" aria-label="Next profiles page" disabled={!results.hasMore || loading} onClick={() => setPage(p => p + 1)}>
              <ChevronRight size={18} />
            </button>
          </div>
        </>
      )}
    </div>
  );
}
