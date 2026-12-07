import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { createClient } from '@supabase/supabase-js';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ZodError } from 'zod';
import { LANGUAGES, runSchema, stressSchema, stressStepSchema, stressReportSchema, solutionSchema, profileSchema, whiteboardSchema, templateSchema, templateQuerySchema, templateIdSchema } from './validation.js';
import { execute, HttpError } from './compiler.js';
import { createJob, publicJob, runStress, runStressCase } from './stress.js';

const asyncRoute = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const jobs = new Map();
const activeRuns = new Map();
const client = token => {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_PUBLISHABLE_KEY) throw new HttpError(503, 'Supabase is not configured. Add the server environment variables.');
  return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    ...(token ? { global: { headers: { Authorization: `Bearer ${token}` } } } : {}),
  });
};
const dbError = error => {
  if (['42P01', 'PGRST205', '42703'].includes(error.code)) throw new HttpError(503, 'Database setup is pending. Run supabase/schema.sql in the Supabase SQL Editor.');
  if (error.code === '23505') throw new HttpError(409, 'That username is already taken.');
  throw new HttpError(502, 'Your data could not be saved or loaded. Please try again.');
};
const templateDbError = error => {
  if (['42P01', 'PGRST205', '42703'].includes(error.code)) throw new HttpError(503, 'Template Vault setup is pending. Run supabase/migrations/20261208_code_templates.sql in the Supabase SQL Editor.');
  dbError(error);
};
const auth = asyncRoute(async (req, res, next) => {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) throw new HttpError(401, 'Sign in to run code and save your work.');
  const db = client(token);
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, 'Your session has expired. Please sign in again.');
  req.user = data.user; req.db = db; next();
});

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
  app.use('/api', auth);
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
    try { res.json(await execute(data, data.input, data.timeLimit, controller.signal)); }
    finally { res.off('close', onClose); activeRuns.set(userId, Math.max(0, (activeRuns.get(userId) || 1) - 1)); if (!activeRuns.get(userId)) activeRuns.delete(userId); }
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
    const { data, error } = await req.db.from('profiles').select('*').eq('id', req.user.id).maybeSingle();
    if (error) dbError(error);
    res.json(data);
  }));
  app.get('/api/whiteboards', asyncRoute(async (req, res) => {
    const { data, error } = await req.db.from('whiteboards').select('id,title,updated_at').eq('user_id', req.user.id).order('updated_at', { ascending: false }).limit(100);
    if (error) dbError(error); res.json(data);
  }));
  app.get('/api/whiteboards/:id', asyncRoute(async (req, res) => {
    const { data, error } = await req.db.from('whiteboards').select('*').eq('id', req.params.id).eq('user_id', req.user.id).maybeSingle();
    if (error) dbError(error); if (!data) throw new HttpError(404, 'Whiteboard not found.'); res.json(data);
  }));
  app.post('/api/whiteboards', asyncRoute(async (req, res) => {
    const { id, ...fields } = whiteboardSchema.parse(req.body);
    const row = { ...fields, user_id: req.user.id };
    const query = id ? req.db.from('whiteboards').update(row).eq('id', id).eq('user_id', req.user.id) : req.db.from('whiteboards').insert(row);
    const { data, error } = await query.select().maybeSingle();
    if (error) dbError(error); if (!data) throw new HttpError(404, 'Whiteboard not found.'); res.status(id ? 200 : 201).json(data);
  }));
  app.delete('/api/whiteboards/:id', asyncRoute(async (req, res) => {
    const { error } = await req.db.from('whiteboards').delete().eq('id', req.params.id).eq('user_id', req.user.id);
    if (error) dbError(error); res.status(204).end();
  }));
  app.patch('/api/profile', asyncRoute(async (req, res) => {
    const fields = profileSchema.parse(req.body);
    const { data, error } = await req.db.from('profiles').upsert({ id: req.user.id, ...fields }).select().single();
    if (error) dbError(error); res.json(data);
  }));
  app.get('/api/solutions', asyncRoute(async (req, res) => {
    const { data, error } = await req.db.from('solutions').select('id,title,language,updated_at').eq('user_id', req.user.id).order('updated_at', { ascending: false }).limit(100);
    if (error) dbError(error); res.json(data);
  }));
  app.get('/api/templates', asyncRoute(async (req, res) => {
    const filters = templateQuerySchema.parse(req.query);
    let query = req.db.from('code_templates')
      .select('id,title,description,language,category,tags,created_at,updated_at', { count: 'exact' })
      .eq('user_id', req.user.id);
    if (filters.search) {
      // Use a single parameterized filter; never interpolate user input into .or().
      const search = filters.search.replace(/[\\%_]/g, character => `\\${character}`);
      query = query.ilike('search_text', `%${search}%`);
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
    const { data, error } = await req.db.from('code_templates').select('id,title,description,language,category,tags,code,created_at,updated_at').eq('id', id).eq('user_id', req.user.id).maybeSingle();
    if (error) templateDbError(error); if (!data) throw new HttpError(404, 'Template not found.'); res.json(data);
  }));
  app.post('/api/templates', asyncRoute(async (req, res) => {
    const fields = templateSchema.parse(req.body);
    const { data, error } = await req.db.from('code_templates').insert({ ...fields, user_id: req.user.id })
      .select('id,title,description,language,category,tags,code,created_at,updated_at').single();
    if (error) templateDbError(error); res.status(201).json(data);
  }));
  app.patch('/api/templates/:id', asyncRoute(async (req, res) => {
    const id = templateIdSchema.parse(req.params.id), fields = templateSchema.parse(req.body);
    const { data, error } = await req.db.from('code_templates').update(fields).eq('id', id).eq('user_id', req.user.id)
      .select('id,title,description,language,category,tags,code,created_at,updated_at').maybeSingle();
    if (error) templateDbError(error); if (!data) throw new HttpError(404, 'Template not found.'); res.json(data);
  }));
  app.delete('/api/templates/:id', asyncRoute(async (req, res) => {
    const id = templateIdSchema.parse(req.params.id);
    const { data, error } = await req.db.from('code_templates').delete().eq('id', id).eq('user_id', req.user.id).select('id').maybeSingle();
    if (error) templateDbError(error); if (!data) throw new HttpError(404, 'Template not found.'); res.status(204).end();
  }));
  app.get('/api/solutions/:id', asyncRoute(async (req, res) => {
    const { data, error } = await req.db.from('solutions').select('*').eq('id', req.params.id).eq('user_id', req.user.id).maybeSingle();
    if (error) dbError(error); if (!data) throw new HttpError(404, 'Solution not found.'); res.json(data);
  }));
  app.post('/api/solutions', asyncRoute(async (req, res) => {
    const { id, ...fields } = solutionSchema.parse(req.body);
    const row = { ...fields, user_id: req.user.id };
    const query = id ? req.db.from('solutions').update(row).eq('id', id).eq('user_id', req.user.id) : req.db.from('solutions').insert(row);
    const { data, error } = await query.select().maybeSingle();
    if (error) dbError(error); if (!data) throw new HttpError(404, 'Solution not found.'); res.status(id ? 200 : 201).json(data);
  }));
  app.delete('/api/solutions/:id', asyncRoute(async (req, res) => {
    const { error } = await req.db.from('solutions').delete().eq('id', req.params.id).eq('user_id', req.user.id);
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
    const { data, error } = await req.db.from('stress_runs').select('*').eq('id', req.params.id).eq('user_id', req.user.id).maybeSingle();
    if (error) dbError(error); if (!data) throw new HttpError(404, 'Saved test not found.'); res.json(data);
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
