import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/app.js';
import { templateSchema, templateQuerySchema } from '../server/validation.js';

test('template validation bounds source, notes, tags, language, and pagination', () => {
  const valid = { title: ' DSU ', language: 'cpp', code: 'int find(int x) { return x; }', tags: ['Graphs', 'graphs', ' DSU '] };
  const parsed = templateSchema.parse(valid);
  assert.equal(parsed.title, 'DSU'); assert.equal(parsed.category, 'General');
  assert.deepEqual(parsed.tags, ['graphs', 'dsu']);
  for (const fields of [{ title: ' ' }, { code: ' \n ' }, { code: 'x'.repeat(90001) }, { language: 'bash' }, { category: '' }, { description: 'x'.repeat(2001) }, { tags: Array(9).fill('tag') }]) {
    assert.ok(!templateSchema.safeParse({ ...valid, ...fields }).success);
  }
  assert.ok(!templateQuerySchema.safeParse({ page: '-1' }).success);
  assert.ok(!templateQuerySchema.safeParse({ pageSize: '1000' }).success);
  assert.ok(!templateQuerySchema.safeParse({ language: 'rust' }).success);
  assert.equal(templateQuerySchema.parse({ page: '2', pageSize: '3', search: '  graph  ' }).search, 'graph');
});

test('template endpoints isolate accounts and support CRUD, search, filtering, and pagination', async t => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_PUBLISHABLE_KEY = 'publishable-test-key';
  const owners = { 'session-a': '11111111-1111-4111-8111-111111111111', 'session-b': '22222222-2222-4222-8222-222222222222' };
  const rows = new Map(); const realFetch = globalThis.fetch;
  let missingTable = false; let lastSearch = '';
  const selected = (row, columns) => columns === '*' ? row : Object.fromEntries(columns.split(',').map(key => [key, row[key]]));
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.origin !== 'https://example.supabase.co') return realFetch(input, options);
    const token = new Headers(options.headers).get('authorization')?.replace('Bearer ', '');
    const owner = owners[token];
    if (url.pathname === '/auth/v1/user') return owner ? Response.json({ id: owner, aud: 'authenticated', user_metadata: {} }) : Response.json({ message: 'Invalid token' }, { status: 401 });
    assert.equal(url.pathname, '/rest/v1/code_templates');
    if (missingTable) return Response.json({ code: 'PGRST205', message: 'Missing code_templates' }, { status: 404 });
    const method = options.method || 'GET';
    const id = url.searchParams.get('id')?.replace('eq.', '');
    const columns = url.searchParams.get('select') || '*';
    const searchText = row => [row.title, row.description, row.category, ...row.tags, row.code].join(' ').toLowerCase();
    if (method === 'POST') {
      const row = JSON.parse(options.body); assert.equal(row.user_id, owner);
      assert.ok(!row.id, 'POST always creates a new template');
      const saved = { ...row, id: crypto.randomUUID(), created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
      saved.search_text = searchText(saved); rows.set(saved.id, saved);
      return Response.json(selected(saved, columns), { status: 201 });
    }
    assert.equal(url.searchParams.get('user_id'), `eq.${owner}`, 'every operation scopes the template to the authenticated owner');
    if (method === 'GET') {
      let matches = [...rows.values()].filter(row => row.user_id === owner && (!id || row.id === id));
      if (url.searchParams.has('language')) matches = matches.filter(row => `eq.${row.language}` === url.searchParams.get('language'));
      if (url.searchParams.has('category')) matches = matches.filter(row => `eq.${row.category}` === url.searchParams.get('category'));
      if (url.searchParams.has('tags')) {
        const tag = url.searchParams.get('tags').slice(5, -2).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
        matches = matches.filter(row => row.tags.includes(tag));
      }
      if (url.searchParams.has('search_text')) {
        lastSearch = url.searchParams.get('search_text');
        const term = lastSearch.slice(7, -1).replace(/\\([\\%_])/g, '$1').toLowerCase();
        matches = matches.filter(row => row.search_text.includes(term));
      }
      const count = matches.length, offset = Number(url.searchParams.get('offset') || 0), limit = Number(url.searchParams.get('limit') || 100);
      matches = matches.slice(offset, offset + limit);
      return Response.json(matches.map(row => selected(row, columns)), { headers: { 'Content-Range': `${offset}-${offset + matches.length - 1}/${count}` } });
    }
    const row = rows.get(id), owned = row?.user_id === owner;
    if (method === 'PATCH') {
      if (!owned) return Response.json(null);
      const updated = { ...row, ...JSON.parse(options.body) };
      updated.search_text = searchText(updated); rows.set(id, updated);
      return Response.json(selected(updated, columns));
    }
    if (method === 'DELETE') {
      if (!owned) return Response.json(null);
      rows.delete(id); return Response.json({ id });
    }
    throw new Error(`Unexpected method ${method}`);
  };
  t.after(() => { globalThis.fetch = realFetch; });
  const server = createApp({ serverless: true, serveFrontend: false }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const request = (token, route = '', method = 'GET', body) => realFetch(`http://127.0.0.1:${server.address().port}/api/templates${route}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const source = { title: 'DSU', language: 'cpp', category: 'Graphs', description: 'Connectivity', tags: ['graph', 'dsu'], code: 'int find_root(int x) { return x; }' };
  assert.equal((await request('invalid-session')).status, 401);
  const created = await request('session-a', '', 'POST', { ...source, user_id: owners['session-b'] });
  assert.equal(created.status, 201); const saved = await created.json();
  assert.ok(!('user_id' in saved)); assert.equal(rows.get(saved.id).user_id, owners['session-a']);
  const list = await (await request('session-a')).json();
  assert.equal(list.total, 1); assert.equal(list.items[0].title, 'DSU');
  assert.ok(!('code' in list.items[0])); assert.ok(!('search_text' in list.items[0]));
  const clipboard = await (await request('session-a', '?view=clipboard')).json();
  assert.deepEqual(clipboard.items, [{ id: saved.id, title: source.title, language: source.language, code: source.code }]);
  assert.equal((await (await request('session-b', '?view=clipboard')).json()).total, 0);
  assert.equal((await (await request('session-b')).json()).total, 0);
  for (const method of ['GET', 'PATCH', 'DELETE']) assert.equal((await request('session-b', `/${saved.id}`, method, method === 'PATCH' ? source : undefined)).status, 404);
  assert.equal((await request('session-a', '/not-a-uuid')).status, 400);
  assert.equal((await request('session-a', `/${saved.id}`)).status, 200);
  assert.equal((await (await request('session-a', '?search=find_root')).json()).total, 1);
  assert.ok(lastSearch.includes('find\\_root'));
  assert.equal((await (await request('session-a', '?language=python')).json()).total, 0);
  assert.equal((await (await request('session-a', '?category=Graphs&tag=dsu')).json()).total, 1);
  const unusualTag = 'bit{mask}"';
  const tagged = await request('session-a', '', 'POST', { ...source, title: 'Tagged snippet', tags: [unusualTag] });
  const taggedId = (await tagged.json()).id;
  assert.equal((await (await request('session-a', `?tag=${encodeURIComponent(unusualTag)}`)).json()).total, 1);
  await request('session-a', `/${taggedId}`, 'DELETE');
  await request('session-a', '', 'POST', { ...source, title: 'Binary search', category: 'General', tags: ['search'] });
  const page = await (await request('session-a', '?page=1&pageSize=1')).json();
  assert.equal(page.total, 2); assert.equal(page.items.length, 1); assert.equal(page.hasMore, true);
  assert.equal((await (await request('session-a', '?page=2&pageSize=1')).json()).hasMore, false);
  const update = await request('session-a', `/${saved.id}`, 'PATCH', { ...source, title: 'Union Find', tags: ['DSU', 'dsu'], user_id: owners['session-b'] });
  assert.equal(update.status, 200); const updated = await update.json(); assert.equal(updated.title, 'Union Find'); assert.deepEqual(updated.tags, ['dsu']);
  assert.equal(rows.get(saved.id).user_id, owners['session-a']);
  assert.equal((await request('session-a', '', 'POST', { ...source, code: ' ' })).status, 400);
  assert.equal((await request('session-a', `/${saved.id}`, 'DELETE')).status, 204); assert.ok(!rows.has(saved.id));
  missingTable = true;
  const pending = await request('session-a'); assert.equal(pending.status, 503); assert.match((await pending.json()).error, /20261208_code_templates.sql/);
});
