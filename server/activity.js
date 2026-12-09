const DAY_MS = 86_400_000;
const MISSING_SCHEMA_CODES = new Set(['42P01', 'PGRST205', '42703']);

export const escapeLike = value => String(value).replace(/[\\%_]/g, ch => `\\${ch}`);

export function toDayKey(value, tzOffset = 0) {
  const ms = typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + tzOffset * 60_000).toISOString().slice(0, 10);
}

export function addDays(dayKey, delta) {
  const [y, m, d] = dayKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

function dayOfWeek(dayKey) {
  const [y, m, d] = dayKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function classifyEvent(type) {
  if (type === 'run' || type === 'stress_save') return 'runs';
  if (type === 'solution_save' || type === 'template_save') return 'codeSaves';
  if (type === 'whiteboard_save') return 'whiteboardSaves';
  return null;
}

function levelFor(total, maxDayTotal) {
  if (total <= 0) return 0;
  if (maxDayTotal >= 8) return Math.min(4, Math.ceil((total / maxDayTotal) * 4));
  if (total === 1) return 1;
  if (total <= 3) return 2;
  if (total <= 5) return 3;
  return 4;
}

/** Aggregate raw activity events into a 52/53-week GitHub-style heatmap grid and summary. */
export function buildHeatmap(events, { year, tzOffset = 0, now = Date.now() } = {}) {
  const todayKey = toDayKey(now, tzOffset);
  const currentYear = Number(todayKey.slice(0, 4));
  const years = new Set([currentYear]);
  const allCounts = new Map();

  for (const event of events) {
    const key = toDayKey(event.created_at, tzOffset);
    const bucketKey = classifyEvent(event.event_type);
    if (!key || !bucketKey) continue;
    years.add(Number(key.slice(0, 4)));
    let entry = allCounts.get(key);
    if (!entry) {
      entry = { runs: 0, codeSaves: 0, whiteboardSaves: 0, total: 0 };
      allCounts.set(key, entry);
    }
    entry[bucketKey] += 1;
    entry.total += 1;
  }

  const rangeStart = year ? `${year}-01-01` : addDays(todayKey, -364);
  const rangeEnd = year ? `${year}-12-31` : todayKey;
  const gridStart = addDays(rangeStart, -dayOfWeek(rangeStart));
  const gridEnd = addDays(rangeEnd, 6 - dayOfWeek(rangeEnd));

  let totalActivities = 0;
  let totalRuns = 0;
  let totalCodeSaves = 0;
  let totalWhiteboardSaves = 0;
  let activeDays = 0;
  let maxDayTotal = 0;
  let longestStreak = 0;
  let runningStreak = 0;

  const rawDays = [];
  for (let cursor = gridStart; cursor <= gridEnd; cursor = addDays(cursor, 1)) {
    const inRange = cursor >= rangeStart && cursor <= rangeEnd;
    const stats = inRange ? allCounts.get(cursor) : null;
    const runs = stats?.runs || 0;
    const codeSaves = stats?.codeSaves || 0;
    const whiteboardSaves = stats?.whiteboardSaves || 0;
    const total = stats?.total || 0;
    if (inRange) {
      if (total > 0) {
        activeDays += 1;
        runningStreak += 1;
        if (runningStreak > longestStreak) longestStreak = runningStreak;
      } else {
        runningStreak = 0;
      }
      totalActivities += total;
      totalRuns += runs;
      totalCodeSaves += codeSaves;
      totalWhiteboardSaves += whiteboardSaves;
      if (total > maxDayTotal) maxDayTotal = total;
    }
    rawDays.push({ date: cursor, total, runs, codeSaves, whiteboardSaves, inRange });
  }

  let currentStreak = 0;
  let streakCursor = allCounts.has(todayKey) ? todayKey : addDays(todayKey, -1);
  while (allCounts.has(streakCursor)) {
    currentStreak += 1;
    streakCursor = addDays(streakCursor, -1);
  }

  const days = rawDays.map(day => ({
    ...day,
    level: day.inRange ? levelFor(day.total, maxDayTotal) : 0,
  }));

  return {
    mode: year ? 'year' : 'rolling',
    year: year ?? null,
    rangeStart,
    rangeEnd,
    availableYears: [...years].sort((a, b) => b - a),
    summary: {
      totalActivities,
      totalRuns,
      totalCodeSaves,
      totalWhiteboardSaves,
      activeDays,
      currentStreak,
      longestStreak,
    },
    days,
  };
}

function buildUsernameBase(user) {
  const raw = String(user.user_metadata?.username || user.email?.split('@')[0] || '');
  const cleaned = raw.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 24);
  if (cleaned.length >= 3) return cleaned;
  const idSuffix = String(user.id || '').replace(/-/g, '').slice(0, 8) || 'player';
  return `user_${idSuffix}`.slice(0, 24);
}

/** Ensure an authenticated user has a public profile row without failing on handle collisions. */
export async function ensureProfile(db, user) {
  const existing = await db.from('profiles').select('id,username,created_at').eq('id', user.id).maybeSingle();
  if (existing.error) throw existing.error;
  if (existing.data) return existing.data;

  const base = buildUsernameBase(user);
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const suffix = attempt === 0 ? '' : `_${attempt}`;
    const candidate = attempt < 11
      ? `${base.slice(0, 24 - suffix.length)}${suffix}`
      : `u_${String(user.id).replace(/-/g, '').slice(0, 14)}`;
    const inserted = await db.from('profiles').insert({ id: user.id, username: candidate }).select('id,username,created_at').single();
    if (!inserted.error) return inserted.data;
    if (inserted.error.code !== '23505') throw inserted.error;
    const recheck = await db.from('profiles').select('id,username,created_at').eq('id', user.id).maybeSingle();
    if (recheck.error) throw recheck.error;
    if (recheck.data) return recheck.data;
  }
  throw new Error('Could not provision profile.');
}

/** Record an activity event safely without breaking core actions if the migration is pending. */
export async function safeRecordActivity(db, userId, eventType) {
  try {
    const { error } = await db.from('activity_events').insert({ user_id: userId, event_type: eventType });
    if (error && !MISSING_SCHEMA_CODES.has(error.code)) {
      // Do not fail code execution if telemetry fails transiently.
    }
  } catch {
    // Telemetry is best-effort for IDE runs.
  }
}

export { DAY_MS, MISSING_SCHEMA_CODES };
