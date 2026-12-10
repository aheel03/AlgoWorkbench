import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/app.js';
import { buildHeatmap } from '../server/activity.js';
import { emptyDocument, makePreset } from '../shared/whiteboard.js';

test('buildHeatmap aggregates events by timezone, computes streaks, and assigns intensity levels', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  const events = [
    // At UTC+6 (+360m), 2026-12-09T20:00:00Z is 2026-12-10 local time
    { event_type: 'run', created_at: '2026-12-09T20:00:00Z' },
    { event_type: 'stress_save', created_at: '2026-12-10T02:00:00Z' },
    { event_type: 'solution_save', created_at: '2026-12-09T09:00:00Z' },
    { event_type: 'template_save', created_at: '2026-12-09T10:00:00Z' },
    { event_type: 'whiteboard_save', created_at: '2026-12-09T11:00:00Z' },
    { event_type: 'run', created_at: '2026-12-05T10:00:00Z' },
    { event_type: 'solution_save', created_at: '2025-11-15T10:00:00Z' },
  ];

  const rolling = buildHeatmap(events, { tzOffset: 360, now });
  assert.equal(rolling.mode, 'rolling');
  assert.equal(rolling.rangeEnd, '2026-12-10');
  assert.deepEqual(rolling.availableYears, [2026, 2025]);
  assert.equal(rolling.summary.totalActivities, 6);
  assert.equal(rolling.summary.totalRuns, 3);
  assert.equal(rolling.summary.totalCodeSaves, 2);
  assert.equal(rolling.summary.totalWhiteboardSaves, 1);
  assert.equal(rolling.summary.activeDays, 3);
  assert.equal(rolling.summary.currentStreak, 2);
  assert.equal(rolling.summary.longestStreak, 2);
  assert.equal(rolling.days.length % 7, 0);

  const dec10 = rolling.days.find(d => d.date === '2026-12-10');
  const dec09 = rolling.days.find(d => d.date === '2026-12-09');
  assert.equal(dec10.total, 2);
  assert.equal(dec10.runs, 2);
  assert.equal(dec10.level, 2);
  assert.equal(dec09.total, 3);
  assert.equal(dec09.codeSaves, 2);
  assert.equal(dec09.whiteboardSaves, 1);
  assert.equal(dec09.level, 2);

  const yr2025 = buildHeatmap(events, { year: 2025, tzOffset: 0, now });
  assert.equal(yr2025.mode, 'year');
  assert.equal(yr2025.rangeStart, '2025-01-01');
  assert.equal(yr2025.rangeEnd, '2025-12-31');
  assert.equal(yr2025.summary.totalActivities, 1);
  assert.equal(yr2025.summary.totalCodeSaves, 1);
});

test('public profiles, visibility toggles, heatmap activity, and cross-user isolation work end-to-end', async t => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_PUBLISHABLE_KEY = 'publishable-test-key';
  process.env.ONLINECOMPILER_API_KEY = 'compiler-test-key';

  const users = {
    'session-a': { id: '11111111-1111-4111-8111-111111111111', email: 'alice_secret@example.com', user_metadata: { username: 'alice_cp' } },
    'session-b': { id: '22222222-2222-4222-8222-222222222222', email: 'bob_secret@example.com', user_metadata: { username: 'bob_solver' } },
  };
  const profiles = new Map([
    [users['session-a'].id, { id: users['session-a'].id, username: 'alice_cp', created_at: '2026-11-01T00:00:00Z' }],
    [users['session-b'].id, { id: users['session-b'].id, username: 'bob_solver', created_at: '2026-11-02T00:00:00Z' }],
  ]);
  const tables = {
    solutions: new Map(),
    code_templates: new Map(),
    whiteboards: new Map(),
    forum_posts: new Map(),
  };
  const activity = [];
  const pictures = new Map();
  const sessionLogs = new Map();
  let missingMigration = false;
  const realFetch = globalThis.fetch;

  function filterRows(list, url, owner) {
    let result = [...list];
    for (const [key, raw] of url.searchParams.entries()) {
      if (['select', 'order', 'limit', 'offset'].includes(key)) continue;
      if (raw.startsWith('eq.')) {
        const expected = raw.slice(3);
        result = result.filter(r => String(r[key]) === expected);
      } else if (raw.startsWith('in.(')) {
        const set = new Set(raw.slice(4, -1).split(',').filter(Boolean));
        result = result.filter(r => set.has(String(r[key])));
      } else if (raw.startsWith('gte.')) {
        const min = raw.slice(4);
        result = result.filter(r => String(r[key]) >= min);
      } else if (raw.startsWith('ilike.')) {
        const body = raw.slice(6);
        const regexSource = body.replace(/\\(.)|([*%])|(_)|([.+?^${}()|[\]\\])/g, (_, esc, star, under, meta) => {
          if (esc) return esc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          if (star) return '.*';
          if (under) return '.';
          return `\\${meta}`;
        });
        const rx = new RegExp(`^${regexSource}$`, 'i');
        result = result.filter(r => rx.test(String(r[key])));
      }
    }
    if (owner && !url.searchParams.has('user_id') && url.pathname !== '/rest/v1/profiles') {
      // Simulate owner filter if omitted.
      result = result.filter(r => r.user_id === owner || r.is_public === true);
    }
    if (!owner) {
      // Simulate anon RLS: only public items.
      if (!['/rest/v1/profiles', '/rest/v1/activity_events', '/rest/v1/session_logs'].includes(url.pathname)) {
        result = result.filter(r => r.is_public === true);
      }
    }
    return result;
  }

  function project(row, columns) {
    if (!columns || columns === '*') return row;
    return Object.fromEntries(columns.split(',').map(k => [k, row[k]]));
  }

  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.origin === 'https://api.onlinecompiler.io') {
      const data = JSON.parse(options.body);
      return Response.json({
        output: data.code.includes('raise') ? '' : '15\n',
        error: data.code.includes('raise') ? 'RuntimeError' : '',
        status: data.code.includes('raise') ? 'error' : 'success',
        exit_code: data.code.includes('raise') ? 1 : 0,
        time: '0.01',
        memory: '1024',
      });
    }
    if (url.origin !== 'https://example.supabase.co') return realFetch(input, options);
    const headers = new Headers(options.headers);
    const token = headers.get('authorization')?.replace('Bearer ', '');
    const user = users[token] || null;

    if (url.pathname === '/auth/v1/user') {
      return user ? Response.json({ ...user, aud: 'authenticated' }) : Response.json({ message: 'Invalid' }, { status: 401 });
    }
    if (missingMigration && url.pathname === '/rest/v1/activity_events') {
      return Response.json({ code: 'PGRST205', message: 'Missing activity_events' }, { status: 404 });
    }
    if (missingMigration && url.searchParams.get('select')?.includes('is_public')) {
      return Response.json({ code: '42703', message: 'column is_public does not exist' }, { status: 400 });
    }

    const method = options.method || 'GET';
    const columns = url.searchParams.get('select') || '*';

    if (url.pathname === '/rest/v1/session_logs') {
      if (method === 'POST') {
        const log = JSON.parse(options.body);
        assert.equal(log.user_id, user.id);
        const key = `${log.user_id}/${log.id}`;
        assert.match(headers.get('prefer'), /resolution=ignore-duplicates/);
        if (!sessionLogs.has(key)) sessionLogs.set(key, { ...log, event_count: log.events.length });
        return new Response(null, { status: 201 });
      }
      const rows = filterRows([...sessionLogs.values()], url, user?.id);
      if (method === 'DELETE') {
        for (const row of rows) if (row.user_id === user.id) sessionLogs.delete(`${row.user_id}/${row.id}`);
        return new Response(null, { status: 204 });
      }
      return Response.json(rows.map(row => project(row, columns)));
    }

    if (url.pathname === '/rest/v1/profile_pictures') {
      if (method === 'POST') {
        const { user_id, jpeg } = JSON.parse(options.body);
        assert.equal(user_id, user.id);
        pictures.set(user_id, { jpeg });
        return new Response(null, { status: 201 });
      }
      const picture = pictures.get(url.searchParams.get('user_id').slice(3));
      return Response.json(picture ? [picture] : []);
    }

    if (url.pathname === '/rest/v1/profiles') {
      if (method === 'GET') {
        const filtered = filterRows([...profiles.values()], url, user?.id);
        const offset = Number(url.searchParams.get('offset') || 0);
        const limit = Number(url.searchParams.get('limit') || 100);
        const sliced = filtered.slice(offset, offset + limit);
        const accept = headers.get('accept') || '';
        if (accept.includes('vnd.pgrst.object+json')) return Response.json(sliced[0] ? project(sliced[0], columns) : null);
        return Response.json(sliced.map(r => project(r, columns)), { headers: { 'Content-Range': `${offset}-${offset + sliced.length - 1}/${filtered.length}` } });
      }
      if (method === 'POST') {
        const body = JSON.parse(options.body);
        const row = { id: user.id, username: body.username, created_at: new Date().toISOString() };
        profiles.set(user.id, row);
        return Response.json(row, { status: 201 });
      }
    }

    if (url.pathname === '/rest/v1/activity_events') {
      if (method === 'POST') {
        const body = JSON.parse(options.body);
        assert.equal(body.user_id, user.id);
        const row = { id: crypto.randomUUID(), ...body, created_at: new Date().toISOString() };
        activity.push(row);
        return Response.json(row, { status: 201 });
      }
      if (method === 'GET') {
        const filtered = filterRows(activity, url, user?.id);
        return Response.json(filtered.map(r => project(r, columns)));
      }
    }

    const tableName = url.pathname.replace('/rest/v1/', '');
    if (tableName in tables) {
      const store = tables[tableName];
      if (method === 'POST') {
        const body = JSON.parse(options.body);
        assert.equal(body.user_id, user.id);
        const nowIso = new Date().toISOString();
        const row = {
          is_public: true,
          ...body,
          id: crypto.randomUUID(),
          created_at: nowIso,
          updated_at: nowIso,
        };
        store.set(row.id, row);
        const eventMap = { solutions: 'solution_save', code_templates: 'template_save', whiteboards: 'whiteboard_save' };
        activity.push({ id: crypto.randomUUID(), user_id: user.id, event_type: eventMap[tableName], created_at: nowIso });
        return Response.json(project(row, columns), { status: 201 });
      }
      if (method === 'GET') {
        const filtered = filterRows([...store.values()], url, user?.id);
        const accept = headers.get('accept') || '';
        if (accept.includes('vnd.pgrst.object+json')) return Response.json(filtered[0] ? project(filtered[0], columns) : null);
        return Response.json(filtered.map(r => project(r, columns)));
      }
      if (method === 'PATCH') {
        const id = url.searchParams.get('id')?.replace('eq.', '');
        const existing = store.get(id);
        if (!existing || existing.user_id !== user.id) return Response.json(null);
        const patch = JSON.parse(options.body);
        const updated = { ...existing, ...patch, updated_at: new Date().toISOString() };
        store.set(id, updated);
        // Mirror trigger behavior: visibility-only PATCH does not log a save event.
        if (!('is_public' in patch && Object.keys(patch).length === 1)) {
          const eventMap = { solutions: 'solution_save', code_templates: 'template_save', whiteboards: 'whiteboard_save' };
          activity.push({ id: crypto.randomUUID(), user_id: user.id, event_type: eventMap[tableName], created_at: updated.updated_at });
        }
        return Response.json(project(updated, columns));
      }
    }

    throw new Error(`Unexpected request: ${method} ${url.pathname}`);
  };
  t.after(() => { globalThis.fetch = realFetch; });

  const server = createApp({ serverless: true, serveFrontend: false }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = (route, { token, method = 'GET', body } = {}) => realFetch(`${base}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  // Private routes still enforce auth.
  const pictureRoute = '/profile/picture';
  const alicePicture = `/public/pictures/${users['session-a'].id}`;
  assert.equal((await call(alicePicture)).status, 204);
  assert.equal((await call(pictureRoute, { method: 'PUT', body: {} })).status, 401);
  assert.equal((await call(pictureRoute, { method: 'PUT', token: 'session-a', body: { jpeg: 'bad data' } })).status, 400);
  // A one-pixel JPEG.
  const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AJ/AB//Z', 'base64');
  assert.equal((await call(pictureRoute, { method: 'PUT', token: 'session-a', body: {
    jpeg: jpeg.toString('base64'), user_id: users['session-b'].id,
  } })).status, 204);
  const savedPicture = await call(alicePicture);
  assert.equal(savedPicture.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await savedPicture.arrayBuffer()), jpeg);
  assert.equal((await call(`/public/pictures/${users['session-b'].id}`)).status, 204);

  const logId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const logWrite = `/session-logs/${logId}`;
  const logList = '/public/profiles/alice_cp/session-logs';
  const logFile = `${logList}/${logId}`;
  const log = { started_at: '2026-12-10T00:00:00Z', ended_at: '2026-12-10T00:00:01Z', events: [
    [0, 'ide', 'Page opened'], [10, 'ide', 'Key pressed'], [20, 'ide', 'Reset code'],
    [30, 'ide', 'Key: Ctrl+S'], [40, 'ide', 'Control: Custom input'],
  ] };
  assert.equal((await call(logWrite, { method: 'PUT', body: log })).status, 401);
  assert.equal((await call(logWrite, { method: 'PUT', token: 'session-a', body: { ...log, events: [[1, 'ide', 'raw text']] } })).status, 400);
  assert.equal((await call(logWrite, { method: 'PUT', token: 'session-a', body: log })).status, 204);
  assert.equal((await call(logWrite, { method: 'PUT', token: 'session-a', body: log })).status, 204);
  const listed = await (await call(logList)).json();
  assert.deepEqual(listed.items, [{ id: logId, started_at: log.started_at, ended_at: log.ended_at, event_count: 5 }]);
  const download = await call(logFile);
  assert.match(download.headers.get('content-disposition'), /attachment; filename="session-.*\.json"/);
  const { events } = await download.json();
  assert.deepEqual(events[1], { elapsed_ms: 10, page: 'ide', action: 'Key pressed', type: 'keypress', redacted: true });
  assert.deepEqual(events[2], { elapsed_ms: 20, page: 'ide', action: 'Reset code', type: 'button', button: 'Reset code' });
  assert.equal(events[3].key, 'Ctrl+S');
  assert.equal(events[4].control, 'Custom input');
  assert.equal((await call(`/public/profiles/bob_solver/session-logs/${logId}`)).status, 404);
  await call(logWrite, { method: 'DELETE', token: 'session-b' });
  assert.equal((await call(logFile)).status, 200);
  assert.equal((await call(logWrite, { method: 'DELETE', token: 'session-a' })).status, 204);
  assert.equal((await call(logFile)).status, 404);
  assert.equal((await call('/account/heatmap')).status, 401);
  assert.equal((await call('/solutions/11111111-1111-4111-8111-111111111111/visibility', { method: 'PATCH', body: { is_public: false } })).status, 401);

  // Alice runs code twice (one success, one runtime error) -> both count on heatmap.
  assert.equal((await call('/run', { token: 'session-a', method: 'POST', body: { language: 'python', code: 'print(15)' } })).status, 200);
  assert.equal((await call('/run', { token: 'session-a', method: 'POST', body: { language: 'python', code: 'raise Exception("x")' } })).status, 200);

  // Alice saves a public solution (default), a private template, and a public whiteboard.
  const solRes = await call('/solutions', { token: 'session-a', method: 'POST', body: { title: 'Two Sum', language: 'cpp', code: 'int main(){}', input: '' } });
  assert.equal(solRes.status, 201);
  const sol = await solRes.json();
  assert.equal(sol.is_public, true);

  const tplRes = await call('/templates', { token: 'session-a', method: 'POST', body: { title: 'Secret Sieve', language: 'cpp', code: 'void sieve(){}', is_public: false } });
  assert.equal(tplRes.status, 201);
  const tpl = await tplRes.json();
  assert.equal(tpl.is_public, false);

  const wbRes = await call('/whiteboards', { token: 'session-a', method: 'POST', body: { title: 'Tree DP', document: { ...emptyDocument(), elements: makePreset('tree', { x: 400, y: 250 }) } } });
  assert.equal(wbRes.status, 201);
  const wb = await wbRes.json();
  assert.equal(wb.is_public, true);

  // Bob cannot toggle Alice's visibility.
  assert.equal((await call(`/solutions/${sol.id}/visibility`, { token: 'session-b', method: 'PATCH', body: { is_public: false } })).status, 404);
  assert.equal((await call(`/templates/${tpl.id}/visibility`, { token: 'session-b', method: 'PATCH', body: { is_public: true } })).status, 404);
  assert.equal((await call(`/whiteboards/${wb.id}/visibility`, { token: 'session-b', method: 'PATCH', body: { is_public: false } })).status, 404);

  // Guest can browse community directory (search escapes '_' wildcard) and never sees emails.
  const dir = await (await call('/public/profiles?search=alice_cp')).json();
  assert.equal(dir.total, 1);
  assert.equal(dir.items[0].username, 'alice_cp');
  assert.ok(!('email' in dir.items[0]));
  assert.equal(dir.items[0].stats.publicSolutions, 1);
  assert.equal(dir.items[0].stats.publicTemplates, 0);
  assert.equal(dir.items[0].stats.publicWhiteboards, 1);
  assert.equal(dir.items[0].stats.recentActivity, 5);

  // Guest views Alice's public profile: heatmap counts all 5 events (including private template save), while private template is hidden.
  const profile = await (await call('/public/profiles/ALICE_CP')).json();
  assert.equal(profile.profile.username, 'alice_cp');
  assert.equal(profile.heatmap.summary.totalActivities, 5);
  assert.equal(profile.heatmap.summary.totalRuns, 2);
  assert.equal(profile.heatmap.summary.totalCodeSaves, 2);
  assert.equal(profile.heatmap.summary.totalWhiteboardSaves, 1);
  assert.equal(profile.solutions.length, 1);
  assert.equal(profile.templates.length, 0);
  assert.equal(profile.whiteboards.length, 1);

  // Guest can inspect public solution and whiteboard, but gets 404 on private template.
  assert.equal((await call(`/public/profiles/alice_cp/solutions/${sol.id}`)).status, 200);
  assert.equal((await call(`/public/profiles/alice_cp/whiteboards/${wb.id}`)).status, 200);
  assert.equal((await call(`/public/profiles/alice_cp/templates/${tpl.id}`)).status, 404);

  // Alice toggles her solution to private and her template to public (toggling does NOT add extra heatmap events).
  const hideSol = await call(`/solutions/${sol.id}/visibility`, { token: 'session-a', method: 'PATCH', body: { is_public: false } });
  assert.equal(hideSol.status, 200);
  assert.equal((await hideSol.json()).is_public, false);

  const pubTpl = await call(`/templates/${tpl.id}/visibility`, { token: 'session-a', method: 'PATCH', body: { is_public: true } });
  assert.equal(pubTpl.status, 200);
  assert.equal((await pubTpl.json()).is_public, true);

  assert.equal((await call(`/public/profiles/alice_cp/solutions/${sol.id}`)).status, 404);
  assert.equal((await call(`/public/profiles/alice_cp/templates/${tpl.id}`)).status, 200);

  const ownHeatmap = await (await call('/account/heatmap', { token: 'session-a' })).json();
  assert.equal(ownHeatmap.heatmap.summary.totalActivities, 5);

  // Missing migration degrades gracefully on /run and returns 503 with guidance on heatmap/visibility routes.
  missingMigration = true;
  assert.equal((await call('/run', { token: 'session-a', method: 'POST', body: { language: 'python', code: 'print(1)' } })).status, 200);
  const pendingHeatmap = await call('/account/heatmap', { token: 'session-a' });
  assert.equal(pendingHeatmap.status, 503);
  assert.match((await pendingHeatmap.json()).error, /20261209_public_profiles_and_heatmap\.sql/);
});
