import { Avatar } from './Avatar';
import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft, ArrowBigUp, BookOpen, Clock, Edit3, HelpCircle, LoaderCircle,
  MessageSquare, Plus, RefreshCw, Reply, Search, Send, Tag, Trash2, X, ChevronLeft, ChevronRight,
} from 'lucide-react';
import { ErrorBox, Modal } from './components';
import { MathMarkdown, MathMarkdownEditor } from './MathContent';
import { api, errorMessage, useDraft } from './lib';
import type {
  AppContext, ForumComment, ForumPostDetail, ForumPostMeta,
  ForumPostPage, ForumPostThreadResponse, ForumPostType,
} from './types';
import './forum.css';

const TOPICS = ['General', 'Algorithms', 'Data Structures', 'Math & Proofs', 'Problem Help', 'Editorial'];
const emptyPage: ForumPostPage = { items: [], total: 0, page: 1, pageSize: 15, hasMore: false };

type PostDraft = { post_type: ForumPostType; topic: string; title: string; tagsText: string; body: string };
const blankPostDraft: PostDraft = { post_type: 'query', topic: 'Algorithms', title: '', tagsText: '', body: '' };

function parseTags(raw: string): string[] {
  return [...new Set(raw.split(',').map(s => s.trim().toLowerCase()).filter(Boolean))].slice(0, 8);
}

function formatStamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function Forum({ ctx, active, postId, onOpenPost, onBackToForum, onOpenProfile }: {
  ctx: AppContext;
  active: boolean;
  postId: string;
  onOpenPost: (id: string) => void;
  onBackToForum: () => void;
  onOpenProfile: (username: string) => void;
}) {
  // Feed state
  const [typeFilter, setTypeFilter] = useState<ForumPostType | ''>('');
  const [topicFilter, setTopicFilter] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [refreshFeed, setRefreshFeed] = useState(0);
  const [feed, setFeed] = useState<ForumPostPage>(emptyPage);
  const [feedLoading, setFeedLoading] = useState(false);
  const [feedError, setFeedError] = useState<string | null>(null);

  // Thread state
  const [thread, setThread] = useState<ForumPostThreadResponse | null>(null);
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [refreshThread, setRefreshThread] = useState(0);

  // Composer state (create or edit)
  const [draft, setDraft] = useDraft<PostDraft>(`awb-forum-draft-${ctx.owner}`, blankPostDraft);
  const [composerOpen, setComposerOpen] = useState(false);
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<PostDraft>(blankPostDraft);
  const [savingPost, setSavingPost] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [pendingDeletePost, setPendingDeletePost] = useState<ForumPostDetail | null>(null);
  const [deletingPost, setDeletingPost] = useState(false);

  // Upvote state
  const [votingId, setVotingId] = useState<string | null>(null);

  // Comment state
  const [commentBody, setCommentBody] = useState('');
  const [replyTo, setReplyTo] = useState<ForumComment | null>(null);
  const [replyBody, setReplyBody] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentBody, setEditingCommentBody] = useState('');
  const [savingComment, setSavingComment] = useState(false);
  const [pendingDeleteComment, setPendingDeleteComment] = useState<ForumComment | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  // Load feed (newest to oldest)
  useEffect(() => {
    if (!active || postId) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ page: String(page), pageSize: '15' });
    if (typeFilter) query.set('type', typeFilter);
    if (topicFilter) query.set('topic', topicFilter);
    if (tagFilter) query.set('tag', tagFilter);
    if (debouncedSearch) query.set('search', debouncedSearch);
    setFeedLoading(true);
    setFeedError(null);
    void api<ForumPostPage>(ctx, `/public/posts?${query}`, { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        if (data.total > 0 && !data.items.length && page > 1) {
          setPage(Math.max(1, Math.ceil(data.total / 15)));
          return;
        }
        setFeed(data);
      })
      .catch(e => { if (!controller.signal.aborted) setFeedError(errorMessage(e)); })
      .finally(() => { if (!controller.signal.aborted) setFeedLoading(false); });
    return () => controller.abort();
  }, [active, postId, ctx.owner, typeFilter, topicFilter, tagFilter, debouncedSearch, page, refreshFeed]);

  // Load single post + comments
  useEffect(() => {
    if (!active || !postId) {
      setThread(null);
      return;
    }
    const controller = new AbortController();
    setThreadLoading(true);
    setThreadError(null);
    setReplyTo(null);
    setEditingCommentId(null);
    void api<ForumPostThreadResponse>(ctx, `/public/posts/${encodeURIComponent(postId)}`, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setThread(data); })
      .catch(e => {
        if (!controller.signal.aborted) {
          setThread(null);
          setThreadError(errorMessage(e));
        }
      })
      .finally(() => { if (!controller.signal.aborted) setThreadLoading(false); });
    return () => controller.abort();
  }, [active, postId, ctx.owner, refreshThread]);

  // Organize comments into top-level comments + replies
  const { topComments, repliesByParent } = useMemo(() => {
    const comments = thread?.comments || [];
    const byId = new Set(comments.map(c => c.id));
    const top: ForumComment[] = [];
    const replies = new Map<string, ForumComment[]>();
    for (const c of comments) {
      if (c.parent_id && byId.has(c.parent_id)) {
        const list = replies.get(c.parent_id) || [];
        list.push(c);
        replies.set(c.parent_id, list);
      } else {
        top.push(c);
      }
    }
    return { topComments: top, repliesByParent: replies };
  }, [thread?.comments]);

  function openNewPost() {
    if (!ctx.requireAuth()) return;
    setEditingPostId(null);
    setComposerError(null);
    setComposerOpen(true);
  }

  function openEditPost(post: ForumPostDetail) {
    setEditingPostId(post.id);
    setEditForm({
      post_type: post.post_type,
      topic: post.topic,
      title: post.title,
      tagsText: post.tags.join(', '),
      body: post.body,
    });
    setComposerError(null);
    setComposerOpen(true);
  }

  const activeForm = editingPostId ? editForm : draft;
  const setActiveForm = (updater: (prev: PostDraft) => PostDraft) => {
    if (editingPostId) setEditForm(updater);
    else setDraft(updater);
  };

  async function savePost(e: React.FormEvent) {
    e.preventDefault();
    if (!ctx.requireAuth() || savingPost) return;
    const form = activeForm;
    if (form.title.trim().length < 3) { setComposerError('Title must be at least 3 characters.'); return; }
    if (!form.body.trim()) { setComposerError('Write your post content first.'); return; }

    setSavingPost(true);
    setComposerError(null);
    const payload = {
      post_type: form.post_type,
      topic: form.topic.trim() || 'General',
      title: form.title.trim(),
      body: form.body,
      tags: parseTags(form.tagsText),
    };
    try {
      if (editingPostId) {
        const updated = await api<ForumPostDetail>(ctx, `/posts/${editingPostId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        setThread(prev => prev ? { ...prev, post: updated } : prev);
        setComposerOpen(false);
        ctx.notify('Post updated.');
      } else {
        const created = await api<ForumPostDetail>(ctx, '/posts', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setDraft(blankPostDraft);
        setComposerOpen(false);
        setPage(1);
        setRefreshFeed(r => r + 1);
        onOpenPost(created.id);
        ctx.notify('Post published.');
      }
    } catch (err) {
      setComposerError(errorMessage(err));
    } finally {
      setSavingPost(false);
    }
  }

  async function deletePost() {
    if (!pendingDeletePost || deletingPost) return;
    setDeletingPost(true);
    try {
      await api(ctx, `/posts/${pendingDeletePost.id}`, { method: 'DELETE' });
      setPendingDeletePost(null);
      setRefreshFeed(r => r + 1);
      onBackToForum();
      ctx.notify('Post deleted.');
    } catch (err) {
      setThreadError(errorMessage(err));
      setPendingDeletePost(null);
    } finally {
      setDeletingPost(false);
    }
  }

  async function toggleUpvote(targetId: string) {
    if (!ctx.requireAuth() || votingId) return;
    setVotingId(targetId);
    try {
      const res = await api<{ post_id: string; upvoted: boolean; upvote_count: number }>(ctx, `/posts/${targetId}/upvote`, {
        method: 'POST',
      });
      setFeed(prev => ({
        ...prev,
        items: prev.items.map(item => item.id === targetId
          ? { ...item, viewer_has_upvoted: res.upvoted, upvote_count: res.upvote_count }
          : item),
      }));
      setThread(prev => prev && prev.post.id === targetId
        ? { ...prev, post: { ...prev.post, viewer_has_upvoted: res.upvoted, upvote_count: res.upvote_count } }
        : prev);
    } catch (err) {
      if (postId) setThreadError(errorMessage(err));
      else setFeedError(errorMessage(err));
    } finally {
      setVotingId(null);
    }
  }

  async function submitComment(parentId: string | null = null) {
    if (!ctx.requireAuth() || !thread || submittingComment) return;
    const raw = parentId ? replyBody : commentBody;
    if (!raw.trim()) { setThreadError('Write a comment first.'); return; }
    setSubmittingComment(true);
    setThreadError(null);
    try {
      const created = await api<ForumComment>(ctx, `/posts/${thread.post.id}/comments`, {
        method: 'POST',
        body: JSON.stringify({ body: raw.trim(), parent_id: parentId }),
      });
      setThread(prev => prev ? {
        post: { ...prev.post, comment_count: prev.post.comment_count + 1 },
        comments: [...prev.comments, created],
      } : prev);
      if (parentId) {
        setReplyBody('');
        setReplyTo(null);
      } else {
        setCommentBody('');
      }
      ctx.notify('Comment posted.');
    } catch (err) {
      setThreadError(errorMessage(err));
    } finally {
      setSubmittingComment(false);
    }
  }

  async function saveEditedComment(commentId: string) {
    if (!ctx.requireAuth() || savingComment) return;
    if (!editingCommentBody.trim()) { setThreadError('Comment cannot be empty.'); return; }
    setSavingComment(true);
    setThreadError(null);
    try {
      const updated = await api<ForumComment>(ctx, `/comments/${commentId}`, {
        method: 'PATCH',
        body: JSON.stringify({ body: editingCommentBody.trim() }),
      });
      setThread(prev => prev ? {
        ...prev,
        comments: prev.comments.map(c => c.id === commentId ? updated : c),
      } : prev);
      setEditingCommentId(null);
      setEditingCommentBody('');
      ctx.notify('Comment updated.');
    } catch (err) {
      setThreadError(errorMessage(err));
    } finally {
      setSavingComment(false);
    }
  }

  async function confirmDeleteComment() {
    if (!pendingDeleteComment || !thread) return;
    setSavingComment(true);
    setThreadError(null);
    try {
      await api(ctx, `/comments/${pendingDeleteComment.id}`, { method: 'DELETE' });
      setPendingDeleteComment(null);
      setRefreshThread(r => r + 1);
      ctx.notify('Comment deleted.');
    } catch (err) {
      setThreadError(errorMessage(err));
      setPendingDeleteComment(null);
    } finally {
      setSavingComment(false);
    }
  }

  if (!active) return null;

  function renderComment(comment: ForumComment, isReply = false) {
    const isAuthor = Boolean(ctx.session && ctx.session.user.id === comment.author.id);
    const isEditing = editingCommentId === comment.id;
    const isReplyingHere = replyTo?.id === comment.id;
    const replies = isReply ? [] : (repliesByParent.get(comment.id) || []);

    return (
      <div key={comment.id} className={`forum-comment ${isReply ? 'is-reply' : ''}`}>
        <div className="forum-comment-head">
          <button type="button" className="forum-author-link" onClick={() => onOpenProfile(comment.author.username)}>
            <Avatar className="avatar small" userId={comment.author.id} name={comment.author.username} />
            <strong>@{comment.author.username}</strong>
          </button>
          <span className="muted small-text">{formatStamp(comment.created_at)}</span>
          {comment.updated_at !== comment.created_at && <span className="muted small-text">(edited)</span>}
          <div className="forum-comment-actions">
            {!isReply && (
              <button
                type="button"
                className="button subtle"
                onClick={() => {
                  if (!ctx.requireAuth()) return;
                  if (isReplyingHere) { setReplyTo(null); setReplyBody(''); }
                  else { setReplyTo(comment); setReplyBody(''); }
                }}
              >
                <Reply size={13} /> Reply
              </button>
            )}
            {isAuthor && !isEditing && (
              <>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Edit comment"
                  onClick={() => { setEditingCommentId(comment.id); setEditingCommentBody(comment.body); }}
                >
                  <Edit3 size={14} />
                </button>
                <button
                  type="button"
                  className="icon-button danger-hover"
                  aria-label="Delete comment"
                  onClick={() => setPendingDeleteComment(comment)}
                >
                  <Trash2 size={14} />
                </button>
              </>
            )}
          </div>
        </div>

        {isEditing ? (
          <div className="forum-comment-edit">
            <MathMarkdownEditor
              compact
              minRows={4}
              maxLength={10000}
              ariaLabel="Edit comment"
              value={editingCommentBody}
              onChange={setEditingCommentBody}
            />
            <div className="actions">
              <button type="button" className="button primary" disabled={savingComment} onClick={() => void saveEditedComment(comment.id)}>
                {savingComment ? 'Saving…' : 'Save comment'}
              </button>
              <button type="button" className="button secondary" onClick={() => { setEditingCommentId(null); setEditingCommentBody(''); }}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="forum-comment-body">
            <MathMarkdown content={comment.body} />
          </div>
        )}

        {isReplyingHere && (
          <div className="forum-reply-box">
            <div className="forum-reply-label">
              <span>Replying to <strong>@{comment.author.username}</strong></span>
              <button type="button" className="icon-button" aria-label="Cancel reply" onClick={() => { setReplyTo(null); setReplyBody(''); }}>
                <X size={14} />
              </button>
            </div>
            <MathMarkdownEditor
              compact
              minRows={3}
              maxLength={10000}
              ariaLabel={`Reply to @${comment.author.username}`}
              placeholder="Write a reply with Markdown & LaTeX ($...$)…"
              value={replyBody}
              onChange={setReplyBody}
            />
            <div className="actions">
              <button type="button" className="button primary" disabled={submittingComment} onClick={() => void submitComment(comment.id)}>
                <Send size={13} /> {submittingComment ? 'Posting…' : 'Post reply'}
              </button>
            </div>
          </div>
        )}

        {replies.length > 0 && (
          <div className="forum-replies">
            {replies.map(r => renderComment(r, true))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="page-content forum-page">
      {postId ? (
        <>
          <div className="forum-top-actions">
            <button type="button" className="button secondary" onClick={onBackToForum}>
              <ArrowLeft size={15} /> Back to Forum
            </button>
            {thread && (
              <div className="actions">
                <button type="button" className="button secondary" disabled={threadLoading} onClick={() => setRefreshThread(r => r + 1)}>
                  <RefreshCw size={14} className={threadLoading ? 'spin' : ''} /> Refresh
                </button>
                {ctx.session?.user.id === thread.post.author.id && (
                  <>
                    <button type="button" className="button secondary" onClick={() => openEditPost(thread.post)}>
                      <Edit3 size={14} /> Edit
                    </button>
                    <button type="button" className="button danger" onClick={() => setPendingDeletePost(thread.post)}>
                      <Trash2 size={14} /> Delete
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          <ErrorBox message={threadError} />

          {threadLoading && !thread ? (
            <div className="panel empty-library"><LoaderCircle className="spin" size={28} /><span>Loading post…</span></div>
          ) : !thread ? (
            <div className="panel empty-library">
              <MessageSquare size={36} />
              <h2>Post unavailable</h2>
              <p>{threadError || 'This post could not be found or may have been deleted.'}</p>
              <button type="button" className="button primary" onClick={onBackToForum}>Return to Forum</button>
            </div>
          ) : (
            <div className="forum-thread-stack">
              <article className="panel forum-detail-card">
                <div className="forum-detail-layout">
                  <div className="forum-vote-col">
                    <button
                      type="button"
                      className={`forum-vote-btn ${thread.post.viewer_has_upvoted ? 'voted' : ''}`}
                      aria-label={thread.post.viewer_has_upvoted ? 'Remove upvote' : 'Upvote post'}
                      aria-pressed={thread.post.viewer_has_upvoted}
                      disabled={votingId === thread.post.id}
                      onClick={() => void toggleUpvote(thread.post.id)}
                    >
                      <ArrowBigUp size={20} fill={thread.post.viewer_has_upvoted ? 'currentColor' : 'none'} />
                      <span>{thread.post.upvote_count}</span>
                    </button>
                  </div>

                  <div className="forum-detail-main">
                    <div className="forum-badges">
                      <span className={`tag ${thread.post.post_type === 'query' ? 'purple' : ''}`}>
                        {thread.post.post_type === 'query' ? <HelpCircle size={12} /> : <BookOpen size={12} />}
                        {thread.post.post_type === 'query' ? 'QUERY' : 'BLOG'}
                      </span>
                      <span className="vault-category">{thread.post.topic}</span>
                      {thread.post.tags.map(t => (
                        <button
                          key={t}
                          type="button"
                          className="vault-tag forum-tag-link"
                          onClick={() => { setTagFilter(t); setPage(1); onBackToForum(); }}
                        >
                          #{t}
                        </button>
                      ))}
                    </div>

                    <h1 className="forum-detail-title">{thread.post.title}</h1>

                    <div className="forum-detail-meta">
                      <button type="button" className="forum-author-link" onClick={() => onOpenProfile(thread.post.author.username)}>
                        <Avatar className="avatar small" userId={thread.post.author.id} name={thread.post.author.username} />
                        <strong>@{thread.post.author.username}</strong>
                      </button>
                      <span>·</span>
                      <span>Posted {formatStamp(thread.post.created_at)}</span>
                      {thread.post.updated_at !== thread.post.created_at && (
                        <>
                          <span>·</span>
                          <span>Updated {formatStamp(thread.post.updated_at)}</span>
                        </>
                      )}
                      <span>·</span>
                      <span>{thread.post.comment_count} {thread.post.comment_count === 1 ? 'comment' : 'comments'}</span>
                    </div>

                    <div className="forum-detail-body">
                      <MathMarkdown content={thread.post.body} />
                    </div>
                  </div>
                </div>
              </article>

              <section className="panel forum-comments-panel">
                <div className="panel-header">
                  <h2><MessageSquare size={16} /> Discussion</h2>
                  <span className="count-tag">{thread.comments.length}</span>
                </div>

                <div className="forum-comment-composer">
                  {ctx.session ? (
                    <>
                      <MathMarkdownEditor
                        compact
                        minRows={4}
                        maxLength={10000}
                        ariaLabel="Write a comment"
                        placeholder="Add an answer, proof, or comment using Markdown and LaTeX ($x^2$, $$\\sum$$)…"
                        value={commentBody}
                        onChange={setCommentBody}
                      />
                      <div className="forum-comment-submit-row">
                        <span className="muted small-text">Supports Markdown, code blocks, and KaTeX math (`$...$` / `$$...$$`).</span>
                        <button type="button" className="button primary" disabled={submittingComment} onClick={() => void submitComment(null)}>
                          <Send size={14} /> {submittingComment ? 'Posting…' : 'Post comment'}
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="forum-signin-prompt">
                      <p className="muted">Sign in to upvote posts or join the discussion with LaTeX-formatted comments.</p>
                      <button type="button" className="button primary" onClick={ctx.requireAuth}>Sign in to comment</button>
                    </div>
                  )}
                </div>

                {topComments.length ? (
                  <div className="forum-comments-list">
                    {topComments.map(c => renderComment(c))}
                  </div>
                ) : (
                  <div className="empty-library">
                    <MessageSquare size={28} />
                    <h3>No comments yet</h3>
                    <p>Start the discussion by posting the first reply above.</p>
                  </div>
                )}
              </section>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="page-heading">
            <div>
              <div className="eyebrow"><span className="tiny-square" /> COMMUNITY FORUM</div>
              <h1>Queries &amp; Blogs</h1>
              <p>Ask math &amp; problem queries or publish blogs with full LaTeX support.</p>
            </div>
            <div className="actions">
              <button type="button" className="button secondary" disabled={feedLoading} onClick={() => setRefreshFeed(r => r + 1)}>
                <RefreshCw size={15} className={feedLoading ? 'spin' : ''} /> Refresh
              </button>
              <button type="button" className="button primary" onClick={openNewPost}>
                <Plus size={15} /> New post
              </button>
            </div>
          </div>

          <div className="forum-toolbar panel">
            <div className="forum-type-pills" role="tablist" aria-label="Filter by post type">
              <button type="button" role="tab" aria-selected={typeFilter === ''} className={typeFilter === '' ? 'active' : ''} onClick={() => { setTypeFilter(''); setPage(1); }}>
                All posts
              </button>
              <button type="button" role="tab" aria-selected={typeFilter === 'query'} className={typeFilter === 'query' ? 'active' : ''} onClick={() => { setTypeFilter('query'); setPage(1); }}>
                <HelpCircle size={14} /> Queries
              </button>
              <button type="button" role="tab" aria-selected={typeFilter === 'blog'} className={typeFilter === 'blog' ? 'active' : ''} onClick={() => { setTypeFilter('blog'); setPage(1); }}>
                <BookOpen size={14} /> Blogs
              </button>
            </div>

            <div className="forum-filter-controls">
              <label className="vault-search">
                <Search size={16} />
                <input
                  aria-label="Search forum posts"
                  placeholder="Search titles, LaTeX, topics, tags…"
                  maxLength={200}
                  value={search}
                  onChange={e => { setSearch(e.target.value); setPage(1); }}
                />
              </label>

              <select aria-label="Filter by topic" value={topicFilter} onChange={e => { setTopicFilter(e.target.value); setPage(1); }}>
                <option value="">All topics</option>
                {TOPICS.map(t => <option key={t} value={t}>{t}</option>)}
              </select>

              <span className="tag" title="Posts are ordered from newest to oldest">
                <Clock size={12} /> NEWEST FIRST
              </span>
            </div>
          </div>

          {tagFilter && (
            <div className="forum-active-filters">
              <span className="muted small-text">Filtered by tag:</span>
              <button type="button" className="vault-tag active-filter-chip" onClick={() => { setTagFilter(''); setPage(1); }}>
                <Tag size={11} /> #{tagFilter} <X size={12} />
              </button>
            </div>
          )}

          <ErrorBox message={feedError} />

          {feedLoading ? (
            <div className="panel empty-library"><LoaderCircle className="spin" size={28} /><span>Loading posts…</span></div>
          ) : !feed.items.length ? (
            <div className="panel empty-library">
              <MessageSquare size={36} />
              <h3>{debouncedSearch || typeFilter || topicFilter || tagFilter ? 'No matching posts' : 'No posts yet'}</h3>
              <p>{debouncedSearch || typeFilter || topicFilter || tagFilter ? 'Try clearing one of your filters or search terms.' : 'Be the first to ask a query or publish a blog with LaTeX.'}</p>
              {debouncedSearch || typeFilter || topicFilter || tagFilter ? (
                <button type="button" className="button secondary" onClick={() => { setTypeFilter(''); setTopicFilter(''); setTagFilter(''); setSearch(''); setPage(1); }}>
                  Clear filters
                </button>
              ) : (
                <button type="button" className="button primary" onClick={openNewPost}><Plus size={15} /> Create first post</button>
              )}
            </div>
          ) : (
            <>
              <div className="forum-list">
                {feed.items.map((post: ForumPostMeta) => (
                  <article key={post.id} className="panel forum-card">
                    <div className="forum-vote-col">
                      <button
                        type="button"
                        className={`forum-vote-btn ${post.viewer_has_upvoted ? 'voted' : ''}`}
                        aria-label={post.viewer_has_upvoted ? `Remove upvote from ${post.title}` : `Upvote ${post.title}`}
                        aria-pressed={Boolean(post.viewer_has_upvoted)}
                        disabled={votingId === post.id}
                        onClick={() => void toggleUpvote(post.id)}
                      >
                        <ArrowBigUp size={18} fill={post.viewer_has_upvoted ? 'currentColor' : 'none'} />
                        <span>{post.upvote_count}</span>
                      </button>
                    </div>

                    <div className="forum-card-main">
                      <div className="forum-badges">
                        <span className={`tag ${post.post_type === 'query' ? 'purple' : ''}`}>
                          {post.post_type === 'query' ? <HelpCircle size={11} /> : <BookOpen size={11} />}
                          {post.post_type === 'query' ? 'QUERY' : 'BLOG'}
                        </span>
                        <span className="vault-category">{post.topic}</span>
                        {post.tags.map(t => (
                          <button
                            key={t}
                            type="button"
                            className="vault-tag forum-tag-link"
                            onClick={() => { setTagFilter(t); setPage(1); }}
                          >
                            #{t}
                          </button>
                        ))}
                      </div>

                      <button type="button" className="forum-card-title" onClick={() => onOpenPost(post.id)}>
                        {post.title}
                      </button>

                      {post.excerpt && <p className="forum-card-excerpt">{post.excerpt}</p>}

                      <div className="forum-card-meta">
                        {post.author && (
                          <button type="button" className="forum-author-link" onClick={() => onOpenProfile(post.author!.username)}>
                            @{post.author.username}
                          </button>
                        )}
                        <span>·</span>
                        <span>{formatStamp(post.created_at)}</span>
                        <span>·</span>
                        <button type="button" className="forum-comments-link" onClick={() => onOpenPost(post.id)}>
                          <MessageSquare size={13} /> {post.comment_count} {post.comment_count === 1 ? 'comment' : 'comments'}
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>

              <div className="community-pagination panel">
                <button type="button" className="icon-button" aria-label="Previous posts page" disabled={page <= 1 || feedLoading} onClick={() => setPage(p => p - 1)}>
                  <ChevronLeft size={18} />
                </button>
                <span>Page {page} of {Math.max(1, Math.ceil(feed.total / feed.pageSize))} · {feed.total} {feed.total === 1 ? 'post' : 'posts'}</span>
                <button type="button" className="icon-button" aria-label="Next posts page" disabled={!feed.hasMore || feedLoading} onClick={() => setPage(p => p + 1)}>
                  <ChevronRight size={18} />
                </button>
              </div>
            </>
          )}
        </>
      )}

      {composerOpen && (
        <Modal title={editingPostId ? 'Edit post' : 'Create a forum post'} wide onClose={() => setComposerOpen(false)}>
          <form className="form-stack forum-composer-form" onSubmit={e => void savePost(e)}>
            <div className="segmented" role="radiogroup" aria-label="Post type">
              <button
                type="button"
                className={activeForm.post_type === 'query' ? 'selected' : ''}
                onClick={() => setActiveForm(p => ({ ...p, post_type: 'query' }))}
              >
                <HelpCircle size={14} /> Query
              </button>
              <button
                type="button"
                className={activeForm.post_type === 'blog' ? 'selected' : ''}
                onClick={() => setActiveForm(p => ({ ...p, post_type: 'blog' }))}
              >
                <BookOpen size={14} /> Blog
              </button>
            </div>

            <div className="forum-composer-row">
              <label>
                Topic
                <select value={activeForm.topic} onChange={e => setActiveForm(p => ({ ...p, topic: e.target.value }))}>
                  {TOPICS.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </label>
              <label>
                Tags (comma-separated, up to 8)
                <input
                  placeholder="dp, graphs, number-theory"
                  maxLength={200}
                  value={activeForm.tagsText}
                  onChange={e => setActiveForm(p => ({ ...p, tagsText: e.target.value }))}
                />
              </label>
            </div>

            <label>
              Title
              <input
                required
                minLength={3}
                maxLength={160}
                placeholder={activeForm.post_type === 'query' ? 'e.g. Why does my O(n log n) DP transition fail on mod 1e9+7?' : 'e.g. Tutorial: Centroid Decomposition & Small-to-Large Merging'}
                value={activeForm.title}
                onChange={e => setActiveForm(p => ({ ...p, title: e.target.value }))}
              />
            </label>

            <div>
              <div className="forum-body-label">Content (Markdown + LaTeX)</div>
              <MathMarkdownEditor
                minRows={11}
                maxLength={40000}
                ariaLabel="Post content"
                value={activeForm.body}
                onChange={next => setActiveForm(p => ({ ...p, body: next }))}
              />
            </div>

            <ErrorBox message={composerError} />

            <div className="actions modal-actions">
              <button type="button" className="button secondary" onClick={() => setComposerOpen(false)}>Cancel</button>
              <button type="submit" className="button primary" disabled={savingPost}>
                {savingPost ? 'Saving…' : editingPostId ? 'Save changes' : 'Publish post'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {pendingDeletePost && (
        <Modal title="Delete this post?" onClose={() => setPendingDeletePost(null)}>
          <p className="muted">This permanently deletes <strong>{pendingDeletePost.title}</strong> and all of its comments and upvotes.</p>
          <div className="actions modal-actions">
            <button type="button" className="button secondary" onClick={() => setPendingDeletePost(null)}>Keep post</button>
            <button type="button" className="button danger" disabled={deletingPost} onClick={() => void deletePost()}>
              {deletingPost ? 'Deleting…' : 'Delete post'}
            </button>
          </div>
        </Modal>
      )}

      {pendingDeleteComment && (
        <Modal title="Delete this comment?" onClose={() => setPendingDeleteComment(null)}>
          <p className="muted">This permanently removes your comment from this discussion.</p>
          <div className="actions modal-actions">
            <button type="button" className="button secondary" onClick={() => setPendingDeleteComment(null)}>Keep comment</button>
            <button type="button" className="button danger" disabled={savingComment} onClick={() => void confirmDeleteComment()}>
              {savingComment ? 'Deleting…' : 'Delete comment'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
