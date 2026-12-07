import 'dotenv/config';

// No email is sent and no account is created. The invalid confirmation token only
// checks which return URL Supabase selects; never inspect or print real tokens.
const site = process.argv[2] || 'https://algowb.vercel.app';
const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
  console.error('Missing SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY in the local environment.');
  process.exit(1);
}
const origin = new URL(site).origin;
const checks = await Promise.allSettled([
  (async () => {
    const response = await fetch(`${origin}/api/config`, { signal: AbortSignal.timeout(15000) });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw new Error(`Deployed API configuration is unavailable (HTTP ${response.status}).`);
    const data = await response.json();
    console.log(`Deployed API: HTTP ${response.status}; Supabase project matches local settings: ${data.supabaseUrl === SUPABASE_URL}; publishable key matches: ${data.supabasePublishableKey === SUPABASE_PUBLISHABLE_KEY}.`);
    if (data.supabaseUrl !== SUPABASE_URL || data.supabasePublishableKey !== SUPABASE_PUBLISHABLE_KEY) process.exitCode = 1;
  })(),
  (async () => {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_PUBLISHABLE_KEY }, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Supabase Auth settings are unavailable (HTTP ${response.status}).`);
    const data = await response.json();
    console.log(`Supabase Auth: HTTP ${response.status}; email registration ${data.disable_signup ? 'disabled' : 'enabled'}; email confirmation ${data.mailer_autoconfirm ? 'not required' : 'required'}.`);
  })(),
  (async () => {
    const url = new URL('/auth/v1/verify', SUPABASE_URL);
    url.searchParams.set('type', 'signup');
    url.searchParams.set('token', '0'.repeat(64));
    url.searchParams.set('redirect_to', origin);
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15000) });
    const location = response.headers.get('location');
    if (!location) {
      const error = await response.json().catch(() => ({}));
      throw new Error(`Redirect check returned HTTP ${response.status} without a redirect (${error.error_code || error.msg || 'no public error detail'}); configuration cannot be inferred.`);
    }
    const target = new URL(location, SUPABASE_URL);
    console.log(`Confirmation redirect check: HTTP ${response.status}; requested ${origin}; returned ${target.origin}${target.pathname}.`);
    console.log(target.origin === origin ? 'The production origin is accepted as a confirmation return URL.' : 'The production return URL is not being honored. Check Supabase Site URL and Redirect URLs.');
    if (target.origin !== origin) process.exitCode = 1;
  })(),
]);
for (const check of checks) if (check.status === 'rejected') { console.error(check.reason.message); process.exitCode = 1; }
