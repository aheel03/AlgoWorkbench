import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/app.js';

test('forum posts sort newest-to-oldest, support LaTeX bodies, upvotes, comments, and user isolation', async t => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_PUBLISHABLE_KEY = 'publishable-test-key';
  process.env.ONLINECOMPILER_API_KEY = 'compiler-test-key';

  const users = {
    'token-a': { id: '11111111-1111-4111-8111-111111111111', email: 'alice@example.com', user_metadata: { username: 'alice_cp' } },
    'token-b': { id: '22222222-2222-4222-8222-222222222222', email: 'bob@example.com', user_metadata: { username: 'bob_math' } },
  };
  const profiles = new Map([
    [users['token-a'].id, { id: users['token-a'].id, username: 'alice_cp', created_at: '2026-11-01T00:00:00Z' }],
    [users['token-b'].id, { id: users['token-b'].id, username: 'bob_math', created_at: '2026-11-02T00:00:00Z' }],
  ]);
  const posts = new Map();
  const upvotes = new Map(); // key: `${post_id}:${user_id}`
  const comments = new Map();
  let seq = 0;
  const realFetch = globalThis.fetch;

  function applyFilters(rows, url) {
    let result = [...rows];
    for (const [key, raw] of url.searchParams.entries()) {
      if (['select', 'order', 'limit', 'offset'].includes(key)) continue;
      if (raw.startsWith('eq.')) {
        const expected = raw.slice(3);
        result = result.filter(r => String(r[key]) === expected);
      } else if (raw.startsWith('in.(')) {
        const set = new Set(raw.slice(4, -1).split(',').filter(Boolean));
        result = result.filter(r => set.has(String(r[key])));
      } else if (raw.startsWith('cs.')) {
        const inner = raw.slice(4, -1).replace(/^"|"$/g, '');
        result = result.filter(r => Array.isArray(r[key]) && r[key].includes(inner));
      } else if (raw.startsWith('ilike.')) {
        const needle = raw.slice(6).replace(/^%|%$/g, '').replace(/\\(.)/g, '$1').toLowerCase();
        result = result.filter(r => String(r[key] || '').toLowerCase().includes(needle));
      }
    }
    const orderParam = url.searchParams.get('order');
    if (orderParam) {
      const specs = orderParam.split(',').map(part => {
        const [col, dir] = part.split('.');
        return { col, desc: dir === 'desc' };
      });
      result.sort((a, b) => {
        for (const { col, desc } of specs) {
          const av = String(a[col] ?? '');
          const bv = String(b[col] ?? '');
          if (av !== bv) return desc ? bv.localeCompare(av) : av.localeCompare(bv);
        }
        return 0;
      });
    }
    return result;
  }

  function uuidFor(n) {
    return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  }

  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (!url.origin.startsWith('https://example.supabase.co')) return realFetch(input, init);
    const headers = new Headers(init.headers || {});
    const token = headers.get('authorization')?.replace(/^Bearer /i, '');
    const user = users[token] || null;

    if (url.pathname === '/auth/v1/user') {
      if (!user) return Response.json({ message: 'Invalid token' }, { status: 401 });
      return Response.json(user);
    }

    const method = (init.method || 'GET').toUpperCase();
    const table = url.pathname.replace('/rest/v1/', '');
    const body = init.body ? JSON.parse(init.body) : null;
    const isSingle = headers.get('accept')?.includes('vnd.pgrst.object');

    if (table === 'profiles' && method === 'GET') {
      const rows = applyFilters([...profiles.values()], url);
      return Response.json(isSingle ? (rows[0] || null) : rows);
    }
    if (['solutions', 'code_templates', 'whiteboards', 'activity_events'].includes(table) && method === 'GET') {
      return Response.json([]);
    }

    if (table === 'forum_posts') {
      if (method === 'GET') {
        const all = applyFilters([...posts.values()], url);
        const offset = Number(url.searchParams.get('offset') || 0);
        const limit = Number(url.searchParams.get('limit') || all.length || 100);
        const page = all.slice(offset, offset + limit);
        const resHeaders = {};
        if (headers.get('prefer')?.includes('count=exact')) resHeaders['content-range'] = `0-${Math.max(0, page.length - 1)}/${all.length}`;
        return Response.json(isSingle ? (page[0] || null) : page, { headers: resHeaders });
      }
      if (method === 'POST') {
        seq += 1;
        const ts = new Date(Date.UTC(2026, 11, 10, 0, seq, 0)).toISOString();
        const row = {
          id: uuidFor(seq),
          user_id: user.id,
          post_type: body.post_type,
          topic: body.topic || 'General',
          title: body.title,
          body: body.body,
          tags: body.tags || [],
          upvote_count: 0,
          comment_count: 0,
          search_text: `${body.title} ${body.topic} ${(body.tags || []).join(' ')} ${body.body}`.toLowerCase(),
          created_at: ts,
          updated_at: ts,
        };
        posts.set(row.id, row);
        return Response.json(isSingle ? row : [row], { status: 201 });
      }
      if (method === 'PATCH') {
        const id = url.searchParams.get('id')?.replace('eq.', '');
        const owner = url.searchParams.get('user_id')?.replace('eq.', '');
        const existing = posts.get(id);
        if (!existing || existing.user_id !== owner) return Response.json(isSingle ? null : []);
        const updated = { ...existing, ...body, updated_at: new Date().toISOString() };
        posts.set(id, updated);
        return Response.json(isSingle ? updated : [updated]);
      }
      if (method === 'DELETE') {
        const id = url.searchParams.get('id')?.replace('eq.', '');
        const owner = url.searchParams.get('user_id')?.replace('eq.', '');
        const existing = posts.get(id);
        if (!existing || existing.user_id !== owner) return Response.json(isSingle ? null : []);
        posts.delete(id);
        return Response.json(isSingle ? { id } : [{ id }]);
      }
    }

    if (table === 'forum_post_upvotes') {
      if (method === 'GET') {
        const rows = applyFilters([...upvotes.values()], url);
        return Response.json(isSingle ? (rows[0] || null) : rows);
      }
      if (method === 'POST') {
        const key = `${body.post_id}:${body.user_id}`;
        if (!upvotes.has(key)) {
          upvotes.set(key, { post_id: body.post_id, user_id: body.user_id });
          const p = posts.get(body.post_id);
          if (p) p.upvote_count += 1;
        }
        return Response.json([], { status: 201 });
      }
      if (method === 'DELETE') {
        const pid = url.searchParams.get('post_id')?.replace('eq.', '');
        const uid = url.searchParams.get('user_id')?.replace('eq.', '');
        const key = `${pid}:${uid}`;
        if (upvotes.delete(key)) {
          const p = posts.get(pid);
          if (p) p.upvote_count = Math.max(0, p.upvote_count - 1);
        }
        return Response.json([]);
      }
    }

    if (table === 'forum_comments') {
      if (method === 'GET') {
        const rows = applyFilters([...comments.values()], url);
        return Response.json(isSingle ? (rows[0] || null) : rows);
      }
      if (method === 'POST') {
        seq += 1;
        const ts = new Date(Date.UTC(2026, 11, 10, 1, seq, 0)).toISOString();
        const row = {
          id: uuidFor(1000 + seq),
          post_id: body.post_id,
          user_id: user.id,
          parent_id: body.parent_id || null,
          body: body.body,
          created_at: ts,
          updated_at: ts,
        };
        comments.set(row.id, row);
        const p = posts.get(body.post_id);
        if (p) p.comment_count += 1;
        return Response.json(isSingle ? row : [row], { status: 201 });
      }
      if (method === 'PATCH') {
        const id = url.searchParams.get('id')?.replace('eq.', '');
        const owner = url.searchParams.get('user_id')?.replace('eq.', '');
        const existing = comments.get(id);
        if (!existing || existing.user_id !== owner) return Response.json(isSingle ? null : []);
        const updated = { ...existing, body: body.body, updated_at: new Date().toISOString() };
        comments.set(id, updated);
        return Response.json(isSingle ? updated : [updated]);
      }
      if (method === 'DELETE') {
        const id = url.searchParams.get('id')?.replace('eq.', '');
        const owner = url.searchParams.get('user_id')?.replace('eq.', '');
        const existing = comments.get(id);
        if (!existing || existing.user_id !== owner) return Response.json(isSingle ? null : []);
        comments.delete(id);
        const p = posts.get(existing.post_id);
        if (p) p.comment_count = Math.max(0, p.comment_count - 1);
        return Response.json(isSingle ? { id } : [{ id }]);
      }
    }

    return Response.json({ message: `Unhandled mock: ${method} ${table}` }, { status: 500 });
  };

  t.after(() => { globalThis.fetch = realFetch; });

  const server = createApp({ serveFrontend: false }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  // 1. Alice creates an older query, Bob creates a newer blog with LaTeX.
  const qRes = await fetch(`${base}/api/posts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-a' },
    body: JSON.stringify({
      post_type: 'query',
      topic: 'Math & Proofs',
      title: 'Modular inverse proof for composite modulus?',
      body: 'When does $a^{-1} \\pmod m$ exist?',
      tags: ['math', 'number-theory'],
    }),
  });
  assert.equal(qRes.status, 201);
  const queryPost = await qRes.json();

  const bRes = await fetch(`${base}/api/posts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-b' },
    body: JSON.stringify({
      post_type: 'blog',
      topic: 'Editorial',
      title: 'Intro to FFT & Polynomial Multiplication',
      body: '$$A(x)B(x) = \\sum_{k=0}^{2n} c_k x^k$$',
      tags: ['fft', 'math'],
    }),
  });
  assert.equal(bRes.status, 201);
  const blogPost = await bRes.json();

  // 2. Public feed sorts newest to oldest (Bob's blog first, Alice's query second).
  const feedRes = await fetch(`${base}/api/public/posts`);
  assert.equal(feedRes.status, 200);
  const feed = await feedRes.json();
  assert.equal(feed.total, 2);
  assert.equal(feed.items[0].id, blogPost.id);
  assert.equal(feed.items[1].id, queryPost.id);
  assert.equal(feed.items[0].author.username, 'bob_math');

  // Filter by type=query returns only Alice's query.
  const queryOnly = await (await fetch(`${base}/api/public/posts?type=query`)).json();
  assert.equal(queryOnly.total, 1);
  assert.equal(queryOnly.items[0].id, queryPost.id);

  // 3. Bob upvotes Alice's post; toggle again removes upvote.
  const up1 = await (await fetch(`${base}/api/posts/${queryPost.id}/upvote`, {
    method: 'POST',
    headers: { Authorization: 'Bearer token-b' },
  })).json();
  assert.equal(up1.upvoted, true);
  assert.equal(up1.upvote_count, 1);

  const up2 = await (await fetch(`${base}/api/posts/${queryPost.id}/upvote`, {
    method: 'POST',
    headers: { Authorization: 'Bearer token-b' },
  })).json();
  assert.equal(up2.upvoted, false);
  assert.equal(up2.upvote_count, 0);

  // Re-upvote so viewer_has_upvoted can be verified for Bob.
  await fetch(`${base}/api/posts/${queryPost.id}/upvote`, {
    method: 'POST',
    headers: { Authorization: 'Bearer token-b' },
  });

  // 4. Bob comments on Alice's query, Alice replies.
  const c1Res = await fetch(`${base}/api/posts/${queryPost.id}/comments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-b' },
    body: JSON.stringify({ body: 'It exists iff $\\gcd(a, m) = 1$.' }),
  });
  assert.equal(c1Res.status, 201);
  const c1 = await c1Res.json();

  const c2Res = await fetch(`${base}/api/posts/${queryPost.id}/comments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-a' },
    body: JSON.stringify({ body: 'Thanks! Using extended Euclidean algorithm.', parent_id: c1.id }),
  });
  assert.equal(c2Res.status, 201);

  // 5. Thread read includes full body, comments, and viewer_has_upvoted for Bob.
  const threadForBob = await (await fetch(`${base}/api/public/posts/${queryPost.id}`, {
    headers: { Authorization: 'Bearer token-b' },
  })).json();
  assert.equal(threadForBob.post.viewer_has_upvoted, true);
  assert.equal(threadForBob.post.upvote_count, 1);
  assert.equal(threadForBob.comments.length, 2);
  assert.equal(threadForBob.comments[1].parent_id, c1.id);

  // 6. Cross-user isolation: Bob cannot edit or delete Alice's post or comment.
  const bobEditAlice = await fetch(`${base}/api/posts/${queryPost.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-b' },
    body: JSON.stringify({ post_type: 'query', topic: 'General', title: 'Hijack', body: 'no' }),
  });
  assert.equal(bobEditAlice.status, 404);

  const bobDeleteAlice = await fetch(`${base}/api/posts/${queryPost.id}`, {
    method: 'DELETE',
    headers: { Authorization: 'Bearer token-b' },
  });
  assert.equal(bobDeleteAlice.status, 404);

  // 7. Visiting Alice's public profile shows her forum post.
  const aliceProfile = await (await fetch(`${base}/api/public/profiles/alice_cp`)).json();
  assert.equal(aliceProfile.posts.length, 1);
  assert.equal(aliceProfile.posts[0].id, queryPost.id);
});
