import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { createClient } from '@supabase/supabase-js';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { z, ZodError } from 'zod';
import { MAX_SESSION_EVENTS, sessionPages, sessionActions, sessionEventDetails } from '../shared/session-log.js';
import {
  LANGUAGES, runSchema, stressSchema, stressStepSchema, stressReportSchema,
  solutionSchema, profileSchema, whiteboardSchema, templateSchema, templateQuerySchema,
  templateIdSchema, uuidSchema, visibilitySchema, usernameParamSchema,
  publicProfilesQuerySchema, heatmapQuerySchema,
  forumPostSchema, forumQuerySchema, forumCommentSchema, forumCommentUpdateSchema,
} from './validation.js';
import { execute, HttpError } from './compiler.js';
import { createJob, publicJob, runStress, runStressCase } from './stress.js';
import { buildHeatmap, ensureProfile, escapeLike, MISSING_SCHEMA_CODES, safeRecordActivity } from './activity.js';

const asyncRoute = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const jobs = new Map();
const activeRuns = new Map();
const TEMPLATE_COLS = 'id,title,description,language,category,tags,is_public,created_at,updated_at';
const TEMPLATE_DETAIL_COLS = 'id,title,description,language,category,tags,code,is_public,created_at,updated_at';
const SESSION_LOG_COLS = 'id,started_at,ended_at,event_count';
const sessionLogDbError = error => featureDbError(error, 'supabase/migrations/20261212_session_logs.sql');
const sessionLogSchema = z.object({
  started_at: z.iso.datetime(),
  ended_at: z.iso.datetime(),
  events: z.array(z.tuple([z.number().int().nonnegative(), z.enum(sessionPages), z.enum(sessionActions)])).max(MAX_SESSION_EVENTS),
}).refine(log => {
  const duration = Date.parse(log.ended_at) - Date.parse(log.started_at);
  return duration >= 0 && log.events.every(([offset], i) => offset <= duration && (!i || offset >= log.events[i - 1][0]));
}, 'Session event times must be in order and within the recording period.');

const client = token => {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_PUBLISHABLE_KEY) throw new HttpError(503, 'Supabase is not configured. Add the server environment variables.');
  return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    ...(token ? { global: { headers: { Authorization: `Bearer ${token}` } } } : {}),
  });
};
const dbError = error => {
  if (MISSING_SCHEMA_CODES.has(error.code)) throw new HttpError(503, 'Database setup is pending. Run supabase/schema.sql in the Supabase SQL Editor.');
  if (error.code === '23505') throw new HttpError(409, 'That username is already taken.');
  throw new HttpError(502, 'Your data could not be saved or loaded. Please try again.');
};
const featureDbError = (error, migrationFile) => {
  if (MISSING_SCHEMA_CODES.has(error.code)) throw new HttpError(503, `Database migration is pending. Run ${migrationFile} in the Supabase SQL Editor.`);
  dbError(error);
};
const templateDbError = error => {
  if (error.code === '42703' && /is_public/i.test(error.message || '')) throw new HttpError(503, 'Database migration is pending. Run supabase/migrations/20261209_public_profiles_and_heatmap.sql in the Supabase SQL Editor.');
  if (MISSING_SCHEMA_CODES.has(error.code)) throw new HttpError(503, 'Template Vault setup is pending. Run supabase/migrations/20261208_code_templates.sql in the Supabase SQL Editor.');
  dbError(error);
};
const columnDbError = error => {
  if (error.code === '42703') throw new HttpError(503, 'Database migration is pending. Run supabase/migrations/20261209_public_profiles_and_heatmap.sql in the Supabase SQL Editor.');
  dbError(error);
};
const communityDbError = error => featureDbError(error, 'supabase/migrations/20261209_public_profiles_and_heatmap.sql');
const forumDbError = error => featureDbError(error, 'supabase/migrations/20261210_forum.sql');
const POST_LIST_COLS = 'id,user_id,post_type,topic,title,body,tags,upvote_count,comment_count,created_at,updated_at';
const POST_META_COLS = 'id,post_type,topic,title,tags,upvote_count,comment_count,created_at,updated_at';

function buildExcerpt(body) {
  const plain = String(body || '').replace(/\s+/g, ' ').trim();
  return plain.length > 220 ? `${plain.slice(0, 217)}…` : plain;
}

async function optionalUser(req) {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return { user: null, db: client() };
  const db = client(token);
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) return { user: null, db: client() };
  return { user: data.user, db };
}

async function fetchProfilesMap(db, userIds) {
  const unique = [...new Set((userIds || []).filter(Boolean))];
  const map = new Map();
  if (!unique.length) return map;
  const { data, error } = await db.from('profiles').select('id,username').in('id', unique);
  if (error) communityDbError(error);
  for (const row of data || []) map.set(row.id, row.username);
  return map;
}

async function fetchUpvotedPostIds(db, userId, postIds) {
  const set = new Set();
  if (!userId || !postIds.length) return set;
  const { data, error } = await db.from('forum_post_upvotes').select('post_id').eq('user_id', userId).in('post_id', postIds);
  if (error) forumDbError(error);
  for (const row of data || []) set.add(row.post_id);
  return set;
}

const auth = asyncRoute(async (req, res, next) => {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) throw new HttpError(401, 'Sign in to run code and save your work.');
  const db = client(token);
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, 'Your session has expired. Please sign in again.');
  req.user = data.user; req.db = db; next();
});

async function findPublicProfile(db, rawUsername) {
  const username = usernameParamSchema.parse(rawUsername);
  const { data, error } = await db.from('profiles').select('id,username,created_at').ilike('username', escapeLike(username)).maybeSingle();
  if (error) communityDbError(error);
  if (!data) throw new HttpError(404, 'User profile not found.');
  return data;
}

async function readPublicItem(req, res, table, columns, label) {
  const db = client();
  const profile = await findPublicProfile(db, req.params.username);
  const id = uuidSchema.parse(req.params.id);
  const { data, error } = await db.from(table).select(columns).eq('id', id).eq('user_id', profile.id).eq('is_public', true).maybeSingle();
  if (error) communityDbError(error);
  if (!data) throw new HttpError(404, `${label} not found or is private.`);
  res.json({ profile, item: data });
}

async function toggleVisibility(req, res, table, columns, label, onError) {
  const id = uuidSchema.parse(req.params.id);
  const { is_public } = visibilitySchema.parse(req.body);
  const { data, error } = await req.db.from(table).update({ is_public }).eq('id', id).eq('user_id', req.user.id).select(columns).maybeSingle();
  if (error) onError(error);
  if (!data) throw new HttpError(404, `${label} not found.`);
  res.json(data);
}

function countByUser(rows) {
  const counts = new Map();
  for (const row of rows || []) counts.set(row.user_id, (counts.get(row.user_id) || 0) + 1);
  return counts;
}

export function createApp({ serverless = false, serveFrontend = true } = {}) {
  const app = express();
  app.disable('x-powered-by');
  if (serverless) app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: {
    directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'], fontSrc: ["'self'", 'https://fonts.gstatic.com'], connectSrc: ["'self'", process.env.SUPABASE_URL || 'https://*.supabase.co'], imgSrc: ["'self'", 'data:', 'blob:'] },
  } }));
  app.use(express.json({ limit: '512kb' }));
  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  app.get('/api/config', (_req, res) => {
    const missing = ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY'].filter(key => !process.env[key]);
    if (missing.length) return res.status(503).json({ error: `Server configuration is missing ${missing.join(', ')}. Add these environment variables in your hosting project settings and redeploy.` });
    res.json({
      supabaseUrl: process.env.SUPABASE_URL || '',
      supabasePublishableKey: process.env.SUPABASE_PUBLISHABLE_KEY || '',
      compilerConfigured: Boolean(process.env.ONLINECOMPILER_API_KEY), languages: LANGUAGES,
      stressMode: serverless ? 'stepped' : 'background',
    });
  });
  app.use('/api', rateLimit({ windowMs: 60000, limit: 150, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many requests. Please wait a minute.' } }));

  // Public community profiles & activity endpoints (guest-accessible, strictly read-only on public fields).
  app.get('/api/public/templates', asyncRoute(async (req, res) => {
    const { search, page } = templateQuerySchema.pick({ search: true, page: true }).parse(req.query);
    const pageSize = 8;
    if (!search) return res.json({ items: [], hasMore: false });
    const start = (page - 1) * pageSize;
    const { data, error } = await client().rpc('search_public_templates', { term: search })
      .order('updated_at', { ascending: false }).order('id', { ascending: false }).range(start, start + pageSize);
    if (error?.code === 'PGRST202') throw new HttpError(503, 'Apply supabase/migrations/20261211_public_template_search.sql to enable public template search.');
    if (error) templateDbError(error);
    res.json({ items: data.slice(0, pageSize), hasMore: data.length > pageSize });
  }));
  app.get('/api/public/profiles', asyncRoute(async (req, res) => {
    const { search, page, pageSize } = publicProfilesQuerySchema.parse(req.query);
    const db = client();
    let query = db.from('profiles').select('id,username,created_at', { count: 'exact' });
    if (search) query = query.ilike('username', `%${escapeLike(search)}%`);
    const offset = (page - 1) * pageSize;
    const { data: profiles, count, error } = await query.order('created_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + pageSize - 1);
    if (error) communityDbError(error);
    const list = profiles || [];
    const ids = list.map(p => p.id);
    let solCounts = new Map();
    let tplCounts = new Map();
    let wbCounts = new Map();
    let postCounts = new Map();
    let actCounts = new Map();
    if (ids.length) {
      const since = new Date(Date.now() - 365 * 86_400_000).toISOString();
      const [solRes, tplRes, wbRes, postRes, actRes] = await Promise.all([
        db.from('solutions').select('user_id').in('user_id', ids).eq('is_public', true).limit(5000),
        db.from('code_templates').select('user_id').in('user_id', ids).eq('is_public', true).limit(5000),
        db.from('whiteboards').select('user_id').in('user_id', ids).eq('is_public', true).limit(5000),
        db.from('forum_posts').select('user_id').in('user_id', ids).limit(5000),
        db.from('activity_events').select('user_id').in('user_id', ids).gte('created_at', since).limit(10000),
      ]);
      for (const r of [solRes, tplRes, wbRes, actRes]) if (r.error) communityDbError(r.error);
      if (postRes.error && !MISSING_SCHEMA_CODES.has(postRes.error.code)) forumDbError(postRes.error);
      solCounts = countByUser(solRes.data);
      tplCounts = countByUser(tplRes.data);
      wbCounts = countByUser(wbRes.data);
      postCounts = countByUser(postRes.error ? [] : postRes.data);
      actCounts = countByUser(actRes.data);
    }
    const items = list.map(p => ({
      id: p.id,
      username: p.username,
      created_at: p.created_at,
      stats: {
        publicSolutions: solCounts.get(p.id) || 0,
        publicTemplates: tplCounts.get(p.id) || 0,
        publicWhiteboards: wbCounts.get(p.id) || 0,
        publicPosts: postCounts.get(p.id) || 0,
        recentActivity: actCounts.get(p.id) || 0,
      },
    }));
    res.json({ items, total: count || 0, page, pageSize, hasMore: offset + list.length < (count || 0) });
  }));

  app.get('/api/public/profiles/:username', asyncRoute(async (req, res) => {
    const { year, tzOffset } = heatmapQuerySchema.parse(req.query);
    const db = client();
    const profile = await findPublicProfile(db, req.params.username);
    const [actRes, solRes, tplRes, wbRes, postRes] = await Promise.all([
      db.from('activity_events').select('event_type,created_at').eq('user_id', profile.id).order('created_at', { ascending: false }).limit(20000),
      db.from('solutions').select('id,title,language,is_public,created_at,updated_at').eq('user_id', profile.id).eq('is_public', true).order('updated_at', { ascending: false }).limit(100),
      db.from('code_templates').select(TEMPLATE_COLS).eq('user_id', profile.id).eq('is_public', true).order('updated_at', { ascending: false }).limit(100),
      db.from('whiteboards').select('id,title,is_public,created_at,updated_at').eq('user_id', profile.id).eq('is_public', true).order('updated_at', { ascending: false }).limit(100),
      db.from('forum_posts').select(POST_META_COLS).eq('user_id', profile.id).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(100),
    ]);
    for (const r of [actRes, solRes, tplRes, wbRes]) if (r.error) communityDbError(r.error);
    if (postRes.error && !MISSING_SCHEMA_CODES.has(postRes.error.code)) forumDbError(postRes.error);
    res.json({
      profile,
      heatmap: buildHeatmap(actRes.data || [], { year, tzOffset }),
      solutions: solRes.data || [],
      templates: tplRes.data || [],
      whiteboards: wbRes.data || [],
      posts: postRes.error ? [] : (postRes.data || []),
    });
  }));

  // Public forum read endpoints (newest to oldest; optional auth attaches viewer_has_upvoted).
  app.get('/api/public/posts', asyncRoute(async (req, res) => {
    const filters = forumQuerySchema.parse(req.query);
    const { user, db } = await optionalUser(req);
    let query = db.from('forum_posts').select(POST_LIST_COLS, { count: 'exact' });
    if (filters.type) query = query.eq('post_type', filters.type);
    if (filters.topic) query = query.eq('topic', filters.topic);
    if (filters.tag) {
      const tag = filters.tag.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      query = query.filter('tags', 'cs', `{"${tag}"}`);
    }
    if (filters.search) query = query.ilike('search_text', `%${escapeLike(filters.search)}%`);
    const offset = (filters.page - 1) * filters.pageSize;
    const { data, count, error } = await query
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + filters.pageSize - 1);
    if (error) forumDbError(error);
    const rows = data || [];
    const postIds = rows.map(r => r.id);
    const [profiles, upvoted] = await Promise.all([
      fetchProfilesMap(db, rows.map(r => r.user_id)),
      fetchUpvotedPostIds(db, user?.id, postIds),
    ]);
    const items = rows.map(row => ({
      id: row.id,
      post_type: row.post_type,
      topic: row.topic,
      title: row.title,
      excerpt: buildExcerpt(row.body),
      tags: row.tags || [],
      upvote_count: row.upvote_count ?? 0,
      comment_count: row.comment_count ?? 0,
      viewer_has_upvoted: upvoted.has(row.id),
      author: { id: row.user_id, username: profiles.get(row.user_id) || 'programmer' },
      created_at: row.created_at,
      updated_at: row.updated_at,
    }));
    res.json({ items, total: count || 0, page: filters.page, pageSize: filters.pageSize, hasMore: offset + rows.length < (count || 0) });
  }));

  app.get('/api/public/posts/:id', asyncRoute(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const { user, db } = await optionalUser(req);
    const { data: post, error } = await db.from('forum_posts').select(POST_LIST_COLS).eq('id', id).maybeSingle();
    if (error) forumDbError(error);
    if (!post) throw new HttpError(404, 'Post not found.');
    const [commentsRes, upvoted] = await Promise.all([
      db.from('forum_comments').select('id,post_id,user_id,parent_id,body,created_at,updated_at').eq('post_id', id).order('created_at', { ascending: true }).order('id', { ascending: true }).limit(500),
      fetchUpvotedPostIds(db, user?.id, [id]),
    ]);
    if (commentsRes.error) forumDbError(commentsRes.error);
    const comments = commentsRes.data || [];
    const profiles = await fetchProfilesMap(db, [post.user_id, ...comments.map(c => c.user_id)]);
    res.json({
      post: {
        id: post.id,
        post_type: post.post_type,
        topic: post.topic,
        title: post.title,
        body: post.body,
        tags: post.tags || [],
        upvote_count: post.upvote_count ?? 0,
        comment_count: post.comment_count ?? 0,
        viewer_has_upvoted: upvoted.has(post.id),
        author: { id: post.user_id, username: profiles.get(post.user_id) || 'programmer' },
        created_at: post.created_at,
        updated_at: post.updated_at,
      },
      comments: comments.map(c => ({
        id: c.id,
        post_id: c.post_id,
        parent_id: c.parent_id,
        body: c.body,
        author: { id: c.user_id, username: profiles.get(c.user_id) || 'programmer' },
        created_at: c.created_at,
        updated_at: c.updated_at,
      })),
    });
  }));

  app.get('/api/public/profiles/:username/solutions/:id', asyncRoute((req, res) =>
    readPublicItem(req, res, 'solutions', 'id,title,language,code,input,is_public,created_at,updated_at', 'Solution')));
  app.get('/api/public/profiles/:username/templates/:id', asyncRoute((req, res) =>
    readPublicItem(req, res, 'code_templates', TEMPLATE_DETAIL_COLS, 'Template')));
  app.get('/api/public/profiles/:username/whiteboards/:id', asyncRoute((req, res) =>
    readPublicItem(req, res, 'whiteboards', 'id,title,document,is_public,created_at,updated_at', 'Whiteboard')));

  app.get('/api/public/pictures/:id', asyncRoute(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const { data, error } = await client().from('profile_pictures').select('jpeg').eq('user_id', id).maybeSingle();
    if (error) featureDbError(error, 'supabase/migrations/20261210_profile_pictures.sql');
    res.set('Cache-Control', 'public, no-cache');
    if (!data) return res.status(204).end();
    res.type('image/jpeg').send(Buffer.from(data.jpeg, 'base64'));
  }));

  app.get('/api/public/profiles/:username/session-logs', asyncRoute(async (req, res) => {
    const db = client();
    const profile = await findPublicProfile(db, req.params.username);
    const page = z.coerce.number().int().min(1).max(100000).default(1).parse(req.query.page);
    const start = (page - 1) * 20;
    const { data, error } = await db.from('session_logs').select(SESSION_LOG_COLS)
      .eq('user_id', profile.id).order('started_at', { ascending: false }).order('id', { ascending: false }).range(start, start + 20);
    if (error) sessionLogDbError(error);
    res.json({ items: data.slice(0, 20), hasMore: data.length > 20 });
  }));

  app.get('/api/public/profiles/:username/session-logs/:id', asyncRoute(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const db = client();
    const profile = await findPublicProfile(db, req.params.username);
    const { data, error } = await db.from('session_logs').select(`${SESSION_LOG_COLS},events`)
      .eq('user_id', profile.id).eq('id', id).maybeSingle();
    if (error) sessionLogDbError(error);
    if (!data) throw new HttpError(404, 'Session log not found.');
    const file = {
      profile: profile.username, started_at: data.started_at, ended_at: data.ended_at,
      events: data.events.map(([elapsed_ms, page, action]) => ({ elapsed_ms, page, action, ...sessionEventDetails(action) })),
    };
    res.attachment(`session-${id}.json`).type('application/json').send(JSON.stringify(file, null, 2));
  }));

  app.use('/api', auth);
  app.put('/api/session-logs/:id', asyncRoute(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const fields = sessionLogSchema.parse(req.body);
    try { await ensureProfile(req.db, req.user); }
    catch (error) { dbError(error); }
    const { error } = await req.db.from('session_logs').upsert(
      { ...fields, id, user_id: req.user.id }, { onConflict: 'user_id,id', ignoreDuplicates: true },
    );
    if (error) sessionLogDbError(error);
    res.status(204).end();
  }));

  app.delete('/api/session-logs/:id', asyncRoute(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const { error } = await req.db.from('session_logs').delete().eq('user_id', req.user.id).eq('id', id);
    if (error) sessionLogDbError(error);
    res.status(204).end();
  }));
  app.put('/api/profile/picture', asyncRoute(async (req, res) => {
    const jpeg = req.body?.jpeg;
    if (typeof jpeg !== 'string' || jpeg.length > 65536 || !/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(jpeg)) {
      throw new HttpError(400, 'Choose a valid profile picture.');
    }
    const bytes = Buffer.from(jpeg, 'base64');
    if (bytes.toString('base64') !== jpeg || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) {
      throw new HttpError(400, 'Invalid JPEG thumbnail.');
    }
    const { error } = await req.db.from('profile_pictures').upsert({ user_id: req.user.id, jpeg });
    if (error) featureDbError(error, 'supabase/migrations/20261210_profile_pictures.sql');
    res.status(204).end();
  }));
  const runLimiter = rateLimit({ windowMs: 60000, limit: 20, keyGenerator: req => req.user.id, message: { error: 'You can run code 20 times a minute. Please wait.' } });
  app.post('/api/run', runLimiter, asyncRoute(async (req, res) => {
    const data = runSchema.parse(req.body);
    const userId = req.user.id;
    if ((activeRuns.get(userId) || 0) >= 2) throw new HttpError(429, 'Two programs are already running. Wait for one to finish.');
    if ([...activeRuns.values()].reduce((a, b) => a + b, 0) >= 8) throw new HttpError(429, 'The compiler queue is full. Try again shortly.');
    activeRuns.set(userId, (activeRuns.get(userId) || 0) + 1);
    const controller = new AbortController();
    const onClose = () => { if (!res.writableEnded) controller.abort(); };
    res.on('close', onClose);
    try {
      const result = await execute(data, data.input, data.timeLimit, controller.signal);
      await safeRecordActivity(req.db, userId, 'run');
      res.json(result);
    } finally {
      res.off('close', onClose);
      activeRuns.set(userId, Math.max(0, (activeRuns.get(userId) || 1) - 1));
      if (!activeRuns.get(userId)) activeRuns.delete(userId);
    }
  }));
  app.post('/api/stress/step', rateLimit({ windowMs: 60000, limit: 60, keyGenerator: req => req.user.id, message: { error: 'Stress testing is limited to 60 cases a minute. Please wait before continuing.' } }), asyncRoute(async (req, res) => {
    const { config, iteration } = stressStepSchema.parse(req.body);
    const userId = req.user.id;
    if ((activeRuns.get(userId) || 0) >= 2) throw new HttpError(429, 'Two programs or test cases are already running.');
    if ([...activeRuns.values()].reduce((a, b) => a + b, 0) >= 8) throw new HttpError(429, 'The compiler queue is full. Try again shortly.');
    activeRuns.set(userId, (activeRuns.get(userId) || 0) + 1);
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(100000)]);
    const onClose = () => { if (!res.writableEnded) controller.abort(); };
    res.on('close', onClose);
    try { res.json(await runStressCase(config, iteration, execute, signal)); }
    catch (error) { if (signal.aborted && !controller.signal.aborted) throw new HttpError(504, 'This test case exceeded the request time limit. Try a smaller input or shorter program time limit.'); throw error; }
    finally { res.off('close', onClose); activeRuns.set(userId, Math.max(0, (activeRuns.get(userId) || 1) - 1)); if (!activeRuns.get(userId)) activeRuns.delete(userId); }
  }));
  app.post('/api/stress/save', asyncRoute(async (req, res) => {
    const { config, result } = stressReportSchema.parse(req.body);
    // Reports belong to the authenticated user; never accept a user_id from the browser.
    const { data, error } = await req.db.from('stress_runs').upsert({ id: result.id, user_id: req.user.id, config, result }).select().single();
    if (error) dbError(error); res.json(data);
  }));
  app.post('/api/stress', rateLimit({ windowMs: 60000, limit: 3, keyGenerator: req => req.user.id, message: { error: 'Please wait a minute before starting another stress test.' } }), asyncRoute(async (req, res) => {
    if (serverless) throw new HttpError(409, 'This deployment runs stress tests one case per request. Refresh the page to load the current client.');
    const config = stressSchema.parse(req.body);
    for (const [id, job] of jobs) if (job.finishedAt && Date.now() - job.finishedAt > 30 * 60 * 1000) jobs.delete(id);
    if ([...jobs.values()].some(j => j.userId === req.user.id && j.status === 'running')) throw new HttpError(409, 'You already have a stress test running.');
    if ([...jobs.values()].filter(j => j.status === 'running').length >= 3) throw new HttpError(429, 'The stress test queue is full. Try again shortly.');
    const job = createJob(req.user.id, config); jobs.set(job.id, job);
    res.status(202).json(publicJob(job));
    void runStress(job);
  }));
  const ownedJob = req => {
    const job = jobs.get(req.params.id);
    if (!job || job.userId !== req.user.id) throw new HttpError(404, 'Stress test not found. It may have expired or the server restarted.');
    return job;
  };
  app.get('/api/stress/:id', (req, res, next) => { try { res.json(publicJob(ownedJob(req))); } catch (e) { next(e); } });
  app.delete('/api/stress/:id', (req, res, next) => {
    try { const job = ownedJob(req); if (job.status === 'running') { job.controller.abort(); job.status = 'cancelled'; job.finishedAt = Date.now(); } res.json(publicJob(job)); } catch (e) { next(e); }
  });
  app.get('/api/profile', asyncRoute(async (req, res) => {
    try { res.json(await ensureProfile(req.db, req.user)); }
    catch (error) { dbError(error); }
  }));
  app.get('/api/account/heatmap', asyncRoute(async (req, res) => {
    const { year, tzOffset } = heatmapQuerySchema.parse(req.query);
    let profile;
    try { profile = await ensureProfile(req.db, req.user); }
    catch (error) { dbError(error); }
    const { data, error } = await req.db.from('activity_events').select('event_type,created_at').eq('user_id', req.user.id).order('created_at', { ascending: false }).limit(20000);
    if (error) communityDbError(error);
    res.json({ profile, heatmap: buildHeatmap(data || [], { year, tzOffset }) });
  }));
  app.get('/api/whiteboards', asyncRoute(async (req, res) => {
    const { data, error } = await req.db.from('whiteboards').select('id,title,is_public,updated_at').eq('user_id', req.user.id).order('updated_at', { ascending: false }).limit(100);
    if (error) columnDbError(error); res.json(data);
  }));
  app.get('/api/whiteboards/:id', asyncRoute(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const { data, error } = await req.db.from('whiteboards').select('*').eq('id', id).eq('user_id', req.user.id).maybeSingle();
    if (error) dbError(error); if (!data) throw new HttpError(404, 'Whiteboard not found.'); res.json(data);
  }));
  app.post('/api/whiteboards', asyncRoute(async (req, res) => {
    const { id, ...fields } = whiteboardSchema.parse(req.body);
    const row = { ...fields, user_id: req.user.id };
    const query = id ? req.db.from('whiteboards').update(row).eq('id', id).eq('user_id', req.user.id) : req.db.from('whiteboards').insert(row);
    const { data, error } = await query.select().maybeSingle();
    if (error) columnDbError(error); if (!data) throw new HttpError(404, 'Whiteboard not found.'); res.status(id ? 200 : 201).json(data);
  }));
  app.patch('/api/whiteboards/:id/visibility', asyncRoute((req, res) =>
    toggleVisibility(req, res, 'whiteboards', 'id,title,is_public,updated_at', 'Whiteboard', columnDbError)));
  app.delete('/api/whiteboards/:id', asyncRoute(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const { error } = await req.db.from('whiteboards').delete().eq('id', id).eq('user_id', req.user.id);
    if (error) dbError(error); res.status(204).end();
  }));
  app.patch('/api/profile', asyncRoute(async (req, res) => {
    const fields = profileSchema.parse(req.body);
    const { data, error } = await req.db.from('profiles').upsert({ id: req.user.id, ...fields }).select().single();
    if (error) dbError(error); res.json(data);
  }));
  app.get('/api/solutions', asyncRoute(async (req, res) => {
    const { data, error } = await req.db.from('solutions').select('id,title,language,is_public,updated_at').eq('user_id', req.user.id).order('updated_at', { ascending: false }).limit(100);
    if (error) columnDbError(error); res.json(data);
  }));
  app.get('/api/templates', asyncRoute(async (req, res) => {
    const filters = templateQuerySchema.parse(req.query);
    let query = req.db.from('code_templates')
      .select(filters.view === 'clipboard' ? 'id,title,language,code' : TEMPLATE_COLS, { count: 'exact' })
      .eq('user_id', req.user.id);
    if (filters.search) {
      // Use a single parameterized filter; never interpolate user input into .or().
      query = query.ilike('search_text', `%${escapeLike(filters.search)}%`);
    }
    if (filters.language) query = query.eq('language', filters.language);
    if (filters.category) query = query.eq('category', filters.category);
    if (filters.tag) {
      const tag = filters.tag.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      query = query.filter('tags', 'cs', `{"${tag}"}`);
    }
    const offset = (filters.page - 1) * filters.pageSize;
    const { data, count, error } = await query.order('updated_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + filters.pageSize - 1);
    if (error) templateDbError(error);
    res.json({ items: data, total: count || 0, page: filters.page, pageSize: filters.pageSize, hasMore: offset + data.length < (count || 0) });
  }));
  app.get('/api/templates/:id', asyncRoute(async (req, res) => {
    const id = templateIdSchema.parse(req.params.id);
    const { data, error } = await req.db.from('code_templates').select(TEMPLATE_DETAIL_COLS).eq('id', id).eq('user_id', req.user.id).maybeSingle();
    if (error) templateDbError(error); if (!data) throw new HttpError(404, 'Template not found.'); res.json(data);
  }));
  app.post('/api/templates', asyncRoute(async (req, res) => {
    const fields = templateSchema.parse(req.body);
    const { data, error } = await req.db.from('code_templates').insert({ ...fields, user_id: req.user.id })
      .select(TEMPLATE_DETAIL_COLS).single();
    if (error) templateDbError(error); res.status(201).json(data);
  }));
  app.patch('/api/templates/:id', asyncRoute(async (req, res) => {
    const id = templateIdSchema.parse(req.params.id), fields = templateSchema.parse(req.body);
    const { data, error } = await req.db.from('code_templates').update(fields).eq('id', id).eq('user_id', req.user.id)
      .select(TEMPLATE_DETAIL_COLS).maybeSingle();
    if (error) templateDbError(error); if (!data) throw new HttpError(404, 'Template not found.'); res.json(data);
  }));
  app.patch('/api/templates/:id/visibility', asyncRoute((req, res) =>
    toggleVisibility(req, res, 'code_templates', TEMPLATE_COLS, 'Template', templateDbError)));
  app.delete('/api/templates/:id', asyncRoute(async (req, res) => {
    const id = templateIdSchema.parse(req.params.id);
    const { data, error } = await req.db.from('code_templates').delete().eq('id', id).eq('user_id', req.user.id).select('id').maybeSingle();
    if (error) templateDbError(error); if (!data) throw new HttpError(404, 'Template not found.'); res.status(204).end();
  }));
  app.get('/api/solutions/:id', asyncRoute(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const { data, error } = await req.db.from('solutions').select('*').eq('id', id).eq('user_id', req.user.id).maybeSingle();
    if (error) dbError(error); if (!data) throw new HttpError(404, 'Solution not found.'); res.json(data);
  }));
  app.post('/api/solutions', asyncRoute(async (req, res) => {
    const { id, ...fields } = solutionSchema.parse(req.body);
    const row = { ...fields, user_id: req.user.id };
    const query = id ? req.db.from('solutions').update(row).eq('id', id).eq('user_id', req.user.id) : req.db.from('solutions').insert(row);
    const { data, error } = await query.select().maybeSingle();
    if (error) columnDbError(error); if (!data) throw new HttpError(404, 'Solution not found.'); res.status(id ? 200 : 201).json(data);
  }));
  app.patch('/api/solutions/:id/visibility', asyncRoute((req, res) =>
    toggleVisibility(req, res, 'solutions', 'id,title,language,is_public,updated_at', 'Solution', columnDbError)));
  app.delete('/api/solutions/:id', asyncRoute(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const { error } = await req.db.from('solutions').delete().eq('id', id).eq('user_id', req.user.id);
    if (error) dbError(error); res.status(204).end();
  }));
  app.post('/api/stress/:id/save', asyncRoute(async (req, res) => {
    const job = ownedJob(req);
    if (job.status === 'running') throw new HttpError(409, 'Wait for this test to finish before saving it.');
    const { data, error } = await req.db.from('stress_runs').upsert({ id: job.id, user_id: req.user.id, config: job.config, result: publicJob(job) }).select().single();
    if (error) dbError(error); res.json(data);
  }));
  app.get('/api/history', asyncRoute(async (req, res) => {
    const { data, error } = await req.db.from('stress_runs').select('id,result,created_at').eq('user_id', req.user.id).order('created_at', { ascending: false }).limit(30);
    if (error) dbError(error); res.json(data);
  }));
  app.get('/api/history/:id', asyncRoute(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const { data, error } = await req.db.from('stress_runs').select('*').eq('id', id).eq('user_id', req.user.id).maybeSingle();
    if (error) dbError(error); if (!data) throw new HttpError(404, 'Saved test not found.'); res.json(data);
  }));

  // Authenticated forum write routes.
  const postLimiter = rateLimit({ windowMs: 600000, limit: 15, keyGenerator: req => req.user.id, message: { error: 'You are posting too quickly. Please wait a few minutes.' } });
  const voteLimiter = rateLimit({ windowMs: 60000, limit: 60, keyGenerator: req => req.user.id, message: { error: 'Too many votes in a short time. Please wait a minute.' } });
  const commentLimiter = rateLimit({ windowMs: 300000, limit: 30, keyGenerator: req => req.user.id, message: { error: 'Too many comments in a short time. Please wait a few minutes.' } });

  app.post('/api/posts', postLimiter, asyncRoute(async (req, res) => {
    const fields = forumPostSchema.parse(req.body);
    let profile;
    try { profile = await ensureProfile(req.db, req.user); }
    catch (error) { dbError(error); }
    const { data, error } = await req.db.from('forum_posts').insert({ ...fields, user_id: req.user.id }).select(POST_LIST_COLS).single();
    if (error) forumDbError(error);
    res.status(201).json({
      id: data.id,
      post_type: data.post_type,
      topic: data.topic,
      title: data.title,
      body: data.body,
      tags: data.tags || [],
      upvote_count: data.upvote_count ?? 0,
      comment_count: data.comment_count ?? 0,
      viewer_has_upvoted: false,
      author: { id: profile.id, username: profile.username },
      created_at: data.created_at,
      updated_at: data.updated_at,
    });
  }));

  app.patch('/api/posts/:id', asyncRoute(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const fields = forumPostSchema.parse(req.body);
    const { data, error } = await req.db.from('forum_posts').update(fields).eq('id', id).eq('user_id', req.user.id).select(POST_LIST_COLS).maybeSingle();
    if (error) forumDbError(error);
    if (!data) throw new HttpError(404, 'Post not found.');
    const [profiles, upvoted] = await Promise.all([
      fetchProfilesMap(req.db, [data.user_id]),
      fetchUpvotedPostIds(req.db, req.user.id, [data.id]),
    ]);
    res.json({
      id: data.id,
      post_type: data.post_type,
      topic: data.topic,
      title: data.title,
      body: data.body,
      tags: data.tags || [],
      upvote_count: data.upvote_count ?? 0,
      comment_count: data.comment_count ?? 0,
      viewer_has_upvoted: upvoted.has(data.id),
      author: { id: data.user_id, username: profiles.get(data.user_id) || 'programmer' },
      created_at: data.created_at,
      updated_at: data.updated_at,
    });
  }));

  app.delete('/api/posts/:id', asyncRoute(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const { data, error } = await req.db.from('forum_posts').delete().eq('id', id).eq('user_id', req.user.id).select('id').maybeSingle();
    if (error) forumDbError(error);
    if (!data) throw new HttpError(404, 'Post not found.');
    res.status(204).end();
  }));

  app.post('/api/posts/:id/upvote', voteLimiter, asyncRoute(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const { data: post, error: postErr } = await req.db.from('forum_posts').select('id').eq('id', id).maybeSingle();
    if (postErr) forumDbError(postErr);
    if (!post) throw new HttpError(404, 'Post not found.');
    const { data: existing, error: existErr } = await req.db.from('forum_post_upvotes').select('post_id').eq('post_id', id).eq('user_id', req.user.id).maybeSingle();
    if (existErr) forumDbError(existErr);
    let upvoted;
    if (existing) {
      const { error: delErr } = await req.db.from('forum_post_upvotes').delete().eq('post_id', id).eq('user_id', req.user.id);
      if (delErr) forumDbError(delErr);
      upvoted = false;
    } else {
      const { error: insErr } = await req.db.from('forum_post_upvotes').insert({ post_id: id, user_id: req.user.id });
      if (insErr && insErr.code !== '23505') forumDbError(insErr);
      upvoted = true;
    }
    const { data: updated, error: countErr } = await req.db.from('forum_posts').select('upvote_count').eq('id', id).maybeSingle();
    if (countErr) forumDbError(countErr);
    res.json({ post_id: id, upvoted, upvote_count: updated?.upvote_count ?? 0 });
  }));

  app.post('/api/posts/:id/comments', commentLimiter, asyncRoute(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const fields = forumCommentSchema.parse(req.body);
    const { data: post, error: postErr } = await req.db.from('forum_posts').select('id').eq('id', id).maybeSingle();
    if (postErr) forumDbError(postErr);
    if (!post) throw new HttpError(404, 'Post not found.');
    if (fields.parent_id) {
      const { data: parent, error: parentErr } = await req.db.from('forum_comments').select('id,post_id').eq('id', fields.parent_id).maybeSingle();
      if (parentErr) forumDbError(parentErr);
      if (!parent || parent.post_id !== id) throw new HttpError(400, 'Reply target comment was not found on this post.');
    }
    let profile;
    try { profile = await ensureProfile(req.db, req.user); }
    catch (error) { dbError(error); }
    const { data, error } = await req.db.from('forum_comments').insert({
      post_id: id,
      user_id: req.user.id,
      parent_id: fields.parent_id || null,
      body: fields.body,
    }).select('id,post_id,user_id,parent_id,body,created_at,updated_at').single();
    if (error) forumDbError(error);
    res.status(201).json({
      id: data.id,
      post_id: data.post_id,
      parent_id: data.parent_id,
      body: data.body,
      author: { id: profile.id, username: profile.username },
      created_at: data.created_at,
      updated_at: data.updated_at,
    });
  }));

  app.patch('/api/comments/:id', asyncRoute(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const fields = forumCommentUpdateSchema.parse(req.body);
    const { data, error } = await req.db.from('forum_comments').update({ body: fields.body }).eq('id', id).eq('user_id', req.user.id).select('id,post_id,user_id,parent_id,body,created_at,updated_at').maybeSingle();
    if (error) forumDbError(error);
    if (!data) throw new HttpError(404, 'Comment not found.');
    const profiles = await fetchProfilesMap(req.db, [data.user_id]);
    res.json({
      id: data.id,
      post_id: data.post_id,
      parent_id: data.parent_id,
      body: data.body,
      author: { id: data.user_id, username: profiles.get(data.user_id) || 'programmer' },
      created_at: data.created_at,
      updated_at: data.updated_at,
    });
  }));

  app.delete('/api/comments/:id', asyncRoute(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const { data, error } = await req.db.from('forum_comments').delete().eq('id', id).eq('user_id', req.user.id).select('id').maybeSingle();
    if (error) forumDbError(error);
    if (!data) throw new HttpError(404, 'Comment not found.');
    res.status(204).end();
  }));
  app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found.' }));
  const dist = fileURLToPath(new URL('../dist', import.meta.url));
  if (serveFrontend && existsSync(path.join(dist, 'index.html'))) {
    app.use(express.static(dist));
    app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }
  app.use((error, _req, res, _next) => {
    if (res.headersSent) return;
    if (error instanceof ZodError) return res.status(400).json({ error: error.issues.map(i => i.message).join(' ') });
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Request is too large.' });
    if (error instanceof SyntaxError && 'body' in error) return res.status(400).json({ error: 'Invalid JSON request.' });
    res.status(error.status || 500).json({ error: error.status ? error.message : 'Something went wrong. Please try again.' });
  });
  return app;
}
