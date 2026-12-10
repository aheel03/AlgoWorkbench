import { test, expect, type Page } from '@playwright/test';
import { emptyDocument, makePreset } from '../../shared/whiteboard.js';

const uid = '11111111-1111-4111-8111-111111111111';
const solId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const tplId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const wbId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

async function signedIn(page: Page) {
  await page.addInitScript(() => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const token = [btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' })), btoa(JSON.stringify({ sub: '11111111-1111-4111-8111-111111111111', exp, role: 'authenticated' })), 'test-signature'].join('.');
    localStorage.setItem('sb-hlgkzndgvyumoxnsaozl-auth-token', JSON.stringify({
      access_token: token,
      refresh_token: 'test-refresh',
      token_type: 'bearer',
      expires_at: exp,
      expires_in: 3600,
      user: {
        id: '11111111-1111-4111-8111-111111111111',
        aud: 'authenticated',
        role: 'authenticated',
        email: 'player@example.com',
        created_at: '2026-10-01T00:00:00Z',
        app_metadata: { provider: 'email' },
        user_metadata: { username: 'pixel_player' },
      },
    }));
  });
}

function sampleHeatmap() {
  const days = [];
  const start = Date.UTC(2026, 0, 4); // Sunday
  for (let i = 0; i < 35; i++) {
    const date = new Date(start + i * 86_400_000).toISOString().slice(0, 10);
    const total = i === 10 ? 4 : i === 11 ? 2 : 0;
    days.push({
      date,
      total,
      runs: i === 10 ? 2 : 0,
      codeSaves: i === 10 ? 1 : i === 11 ? 2 : 0,
      whiteboardSaves: i === 10 ? 1 : 0,
      level: i === 10 ? 3 : i === 11 ? 2 : 0,
      inRange: true,
    });
  }
  return {
    mode: 'rolling' as const,
    year: null,
    rangeStart: days[0].date,
    rangeEnd: days.at(-1)!.date,
    availableYears: [2026, 2025],
    summary: {
      totalActivities: 6,
      totalRuns: 2,
      totalCodeSaves: 3,
      totalWhiteboardSaves: 1,
      activeDays: 2,
      currentStreak: 2,
      longestStreak: 2,
    },
    days,
  };
}

test('a signed-in recording publishes redacted events and appears on the public profile', async ({ page }) => {
  await signedIn(page);
  const profile = { id: uid, username: 'pixel_player', created_at: '2026-10-01T00:00:00Z' };
  const logId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  let published = false;
  await page.route('**/api/config', route => route.fulfill({ json: {
    supabaseUrl: 'https://hlgkzndgvyumoxnsaozl.supabase.co', supabasePublishableKey: 'test-key', languages: [],
  } }));
  await page.route('**/api/public/profiles/pixel_player?*', route => route.fulfill({ json: {
    profile, heatmap: sampleHeatmap(), solutions: [], templates: [], whiteboards: [],
  } }));
  await page.route('**/api/session-logs/*', async route => {
    const { events } = route.request().postDataJSON();
    expect(events).toContainEqual([expect.any(Number), 'ide', 'Key pressed']);
    expect(events).toContainEqual([expect.any(Number), 'ide', 'Reset code']);
    expect(events).toContainEqual([expect.any(Number), 'ide', 'Key: Escape']);
    expect(events).toContainEqual([expect.any(Number), 'ide', 'Tools']);
    expect(events).toContainEqual([expect.any(Number), 'tools', 'Page opened']);
    expect(JSON.stringify(events)).not.toContain('private text');
    published = true;
    await route.fulfill({ status: 204 });
  });
  await page.route('**/session-logs?page=*', route => route.fulfill({ json: { hasMore: false, items: published ? [{
    id: logId, started_at: profile.created_at, ended_at: profile.created_at, event_count: 4,
  }] : [] } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Start session' }).click();
  await page.getByRole('button', { name: 'Start recording' }).click();
  const input = page.getByRole('textbox', { name: 'Custom input' });
  await input.pressSequentially('private text');
  await page.getByRole('button', { name: 'Reset code' }).click();
  await page.getByRole('button', { name: 'Close dialog' }).focus();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Tools/ }).click();
  await page.getByRole('button', { name: 'Stop recording' }).click();
  await page.getByRole('button', { name: 'Publish log' }).click();
  await expect(page.getByText('Session log published to your profile.')).toBeVisible();
  await page.goto('/u/pixel_player');
  await page.getByRole('tab', { name: 'Session logs' }).click();
  await expect(page.getByRole('link', { name: 'Download JSON' })).toHaveAttribute('href', `/api/public/profiles/pixel_player/session-logs/${logId}`);
});

test('an account picture upload produces a thumbnail that survives reload', async ({ page }) => {
  await signedIn(page);
  let picture: Buffer | undefined;
  await page.route('**/api/config', route => route.fulfill({ json: {
    supabaseUrl: 'https://hlgkzndgvyumoxnsaozl.supabase.co', supabasePublishableKey: 'test-key', languages: [],
  } }));
  await page.route('**/api/account/heatmap?*', route => route.fulfill({ json: {
    profile: { id: uid, username: 'pixel_player' }, heatmap: sampleHeatmap(),
  } }));
  await page.route('**/api/profile/picture', async route => {
    expect(route.request().method()).toBe('PUT');
    picture = Buffer.from(route.request().postDataJSON().jpeg, 'base64');
    await route.fulfill({ status: 204 });
  });
  await page.route('**/api/public/pictures/**', route => route.fulfill(
    picture ? { body: picture, contentType: 'image/jpeg' } : { status: 204 }
  ));
  await page.goto('/account');
  const picker = page.getByLabel('Profile picture', { exact: true });
  await picker.setInputFiles({ name: 'invalid.png', mimeType: 'image/png', buffer: Buffer.from('invalid') });
  await expect(page.getByText('The image could not be opened. Choose another file.')).toBeVisible();
  expect(picture).toBeUndefined();
  const png = await page.evaluate(() => document.createElement('canvas').toDataURL('image/png').split(',')[1]);
  await picker.setInputFiles({ name: 'avatar.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await expect(page.getByText('Profile picture updated.')).toBeVisible();
  await expect(page.locator('.profile-button img')).toHaveJSProperty('naturalWidth', 192);
  await page.reload();
  await expect(page.locator('.account-panel .profile-picture img')).toHaveJSProperty('naturalHeight', 192);
});

test('guests can discover profiles, inspect heatmaps, and copy public solutions and whiteboards', async ({ page }) => {
  const boardDoc = { ...emptyDocument(), elements: makePreset('tree', { x: 400, y: 250 }) };

  await page.route('**/api/public/profiles?*', async route => {
    const url = new URL(route.request().url());
    const q = (url.searchParams.get('search') || '').toLowerCase();
    const all = [
      { id: uid, username: 'alice_cp', created_at: '2026-10-01T00:00:00Z', stats: { publicSolutions: 1, publicTemplates: 1, publicWhiteboards: 1, recentActivity: 6 } },
      { id: '22222222-2222-4222-8222-222222222222', username: 'bob_graphs', created_at: '2026-10-02T00:00:00Z', stats: { publicSolutions: 0, publicTemplates: 0, publicWhiteboards: 0, recentActivity: 0 } },
    ];
    const items = all.filter(item => !q || item.username.includes(q));
    await route.fulfill({ json: { items, total: items.length, page: 1, pageSize: 18, hasMore: false } });
  });

  await page.route('**/api/public/profiles/alice_cp?*', route => route.fulfill({
    json: {
      profile: { id: uid, username: 'alice_cp', created_at: '2026-10-01T00:00:00Z' },
      heatmap: sampleHeatmap(),
      solutions: [{ id: solId, title: 'Dijkstra Shortest Path', language: 'cpp', is_public: true, created_at: '2026-12-08T10:00:00Z', updated_at: '2026-12-08T10:00:00Z' }],
      templates: [{ id: tplId, title: 'Segment Tree', description: 'Range sum query', language: 'cpp', category: 'Data structures', tags: ['segtree'], is_public: true, created_at: '2026-12-08T10:00:00Z', updated_at: '2026-12-08T10:00:00Z' }],
      whiteboards: [{ id: wbId, title: 'Centroid Tree', is_public: true, created_at: '2026-12-08T10:00:00Z', updated_at: '2026-12-08T10:00:00Z' }],
    },
  }));

  await page.route(`**/api/public/profiles/alice_cp/solutions/${solId}`, route => route.fulfill({
    json: {
      profile: { id: uid, username: 'alice_cp', created_at: '2026-10-01T00:00:00Z' },
      item: { id: solId, title: 'Dijkstra Shortest Path', language: 'cpp', code: '// dijkstra code\nint main() { return 0; }\n', input: '3 2\n', is_public: true, created_at: '2026-12-08T10:00:00Z', updated_at: '2026-12-08T10:00:00Z' },
    },
  }));

  await page.route(`**/api/public/profiles/alice_cp/whiteboards/${wbId}`, route => route.fulfill({
    json: {
      profile: { id: uid, username: 'alice_cp', created_at: '2026-10-01T00:00:00Z' },
      item: { id: wbId, title: 'Centroid Tree', document: boardDoc, is_public: true, created_at: '2026-12-08T10:00:00Z', updated_at: '2026-12-08T10:00:00Z' },
    },
  }));

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/community');
  await expect(page.getByRole('heading', { name: 'Developer profiles' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Search profiles by username' }).fill('alice');
  await expect(page.getByText('@alice_cp')).toBeVisible();
  await expect(page.getByText('@bob_graphs')).toHaveCount(0);

  await page.getByRole('button', { name: /@alice_cp/ }).click();
  await expect(page).toHaveURL(/\/u\/alice_cp$/);
  await expect(page.getByRole('heading', { name: '@alice_cp' })).toBeVisible();
  await expect(page.getByText('6 activities in the last 12 months')).toBeVisible();
  await expect(page.locator('.heatmap-grid .heatmap-cell.level-3')).toHaveCount(1);

  // Inspect public whiteboard preview and open copy in Whiteboard
  await page.getByRole('tab', { name: /Whiteboards/ }).click();
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(page.getByRole('img', { name: 'Whiteboard Centroid Tree' })).toBeVisible();
  await page.getByRole('button', { name: 'Open copy in Whiteboard', exact: true }).click();
  await expect(page).toHaveURL(/\/whiteboard$/);
  await expect(page.getByRole('textbox', { name: 'Board name' })).toHaveValue('Centroid Tree');

  // Navigate back to profile via browser history, inspect solution and copy into IDE
  await page.goBack();
  await expect(page).toHaveURL(/\/u\/alice_cp$/);
  await page.getByRole('button', { name: 'Inspect', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Dijkstra Shortest Path' })).toBeVisible();
  await page.getByRole('button', { name: 'Open copy in IDE', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('.code-panel .cm-content')).toContainText('dijkstra code');
});

test('signed-in user sees heatmap on My account and can toggle public/private visibility', async ({ page }) => {
  await signedIn(page);
  let solutions = [{ id: solId, title: 'Binary Search', language: 'cpp', is_public: true, updated_at: '2026-12-09T09:00:00Z' }];
  let templates = [{ id: tplId, title: 'DSU', description: 'Union find', language: 'cpp', category: 'Graphs', tags: ['dsu'], is_public: true, created_at: '2026-12-09T09:00:00Z', updated_at: '2026-12-09T09:00:00Z' }];

  await page.route('**/api/account/heatmap?*', route => route.fulfill({
    json: { profile: { id: uid, username: 'pixel_player', created_at: '2026-10-01T00:00:00Z' }, heatmap: sampleHeatmap() },
  }));
  await page.route('**/api/solutions', route => route.fulfill({ json: solutions }));
  await page.route('**/api/history', route => route.fulfill({ json: [] }));
  await page.route(`**/api/solutions/${solId}/visibility`, async route => {
    const body = route.request().postDataJSON();
    solutions = solutions.map(s => s.id === solId ? { ...s, is_public: body.is_public } : s);
    await route.fulfill({ json: solutions[0] });
  });
  await page.route('**/api/templates?*', route => route.fulfill({ json: { items: templates, total: 1, page: 1, pageSize: 12, hasMore: false } }));
  await page.route(`**/api/templates/${tplId}/visibility`, async route => {
    const body = route.request().postDataJSON();
    templates = templates.map(t => t.id === tplId ? { ...t, is_public: body.is_public } : t);
    await route.fulfill({ json: templates[0] });
  });

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/account');
  await expect(page.getByText('6 activities in the last 12 months')).toBeVisible();
  await expect(page.getByRole('button', { name: 'View public profile', exact: true })).toBeVisible();

  await page.getByRole('button', { name: /My solutions/ }).click();
  await page.getByRole('button', { name: 'Make Binary Search private', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Make Binary Search public', exact: true })).toBeVisible();

  await page.getByRole('button', { name: /^Template Vault/ }).click();
  await page.getByRole('button', { name: 'Make DSU private', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Make DSU public', exact: true })).toBeVisible();
});

test('community and public profile adapt cleanly to mobile and light mode without overflow', async ({ page }) => {
  await page.route('**/api/public/profiles/alice_cp?*', route => route.fulfill({
    json: {
      profile: { id: uid, username: 'alice_cp', created_at: '2026-10-01T00:00:00Z' },
      heatmap: sampleHeatmap(),
      solutions: [],
      templates: [],
      whiteboards: [],
    },
  }));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/u/alice_cp');
  await expect(page.getByRole('heading', { name: '@alice_cp' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();

  await page.getByRole('combobox', { name: 'Website theme' }).selectOption('light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.screenshot({ path: 'test-results/public-profile-mobile-light.png', fullPage: true });
});
