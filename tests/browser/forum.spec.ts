import { test, expect, type Page } from '@playwright/test';

const uid = '11111111-1111-4111-8111-111111111111';
const postNewId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const postOldId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const commentId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

async function signedIn(page: Page) {
  await page.addInitScript(() => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const token = [
      btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' })),
      btoa(JSON.stringify({ sub: '11111111-1111-4111-8111-111111111111', exp, role: 'authenticated' })),
      'test-signature',
    ].join('.');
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

test('forum lists newest-first, supports LaTeX live preview, upvoting, commenting, and profile posts tab', async ({ page }) => {
  await signedIn(page);

  const posts = [
    {
      id: postNewId,
      post_type: 'blog',
      topic: 'Editorial',
      title: 'Binary Lifting & LCA Notes',
      excerpt: 'Precompute $$2^k$$ ancestors in $O(n \\log n)$.',
      body: 'Precompute $$2^k$$ ancestors in $O(n \\log n)$.',
      tags: ['trees', 'lca'],
      upvote_count: 3,
      comment_count: 1,
      viewer_has_upvoted: false,
      author: { id: uid, username: 'pixel_player' },
      created_at: '2026-12-10T12:00:00Z',
      updated_at: '2026-12-10T12:00:00Z',
    },
    {
      id: postOldId,
      post_type: 'query',
      topic: 'Math & Proofs',
      title: 'Why is Euler totient multiplicative?',
      excerpt: 'Prove $\\varphi(mn) = \\varphi(m)\\varphi(n)$ for $\\gcd(m,n)=1$.',
      body: 'Prove $\\varphi(mn) = \\varphi(m)\\varphi(n)$ for $\\gcd(m,n)=1$.',
      tags: ['number-theory'],
      upvote_count: 5,
      comment_count: 0,
      viewer_has_upvoted: false,
      author: { id: '22222222-2222-4222-8222-222222222222', username: 'alice_cp' },
      created_at: '2026-12-09T12:00:00Z',
      updated_at: '2026-12-09T12:00:00Z',
    },
  ];
  const comments = [
    {
      id: commentId,
      post_id: postNewId,
      parent_id: null,
      body: 'Great explanation of $O(\\log n)$ queries!',
      author: { id: '22222222-2222-4222-8222-222222222222', username: 'alice_cp' },
      created_at: '2026-12-10T12:05:00Z',
      updated_at: '2026-12-10T12:05:00Z',
    },
  ];

  await page.route('**/api/public/posts?*', async route => {
    const url = new URL(route.request().url());
    const type = url.searchParams.get('type');
    const filtered = type ? posts.filter(p => p.post_type === type) : posts;
    await route.fulfill({ json: { items: filtered, total: filtered.length, page: 1, pageSize: 15, hasMore: false } });
  });

  await page.route(`**/api/public/posts/${postNewId}`, route => route.fulfill({
    json: { post: posts[0], comments },
  }));

  await page.route(`**/api/posts/${postNewId}/upvote`, route => {
    posts[0].viewer_has_upvoted = !posts[0].viewer_has_upvoted;
    posts[0].upvote_count += posts[0].viewer_has_upvoted ? 1 : -1;
    return route.fulfill({ json: { post_id: postNewId, upvoted: posts[0].viewer_has_upvoted, upvote_count: posts[0].upvote_count } });
  });

  await page.route(`**/api/posts/${postNewId}/comments`, async route => {
    const body = route.request().postDataJSON();
    const created = {
      id: '99999999-9999-4999-8999-999999999999',
      post_id: postNewId,
      parent_id: body.parent_id || null,
      body: body.body,
      author: { id: uid, username: 'pixel_player' },
      created_at: '2026-12-10T12:10:00Z',
      updated_at: '2026-12-10T12:10:00Z',
    };
    comments.push(created);
    posts[0].comment_count += 1;
    await route.fulfill({ status: 201, json: created });
  });

  await page.route('**/api/public/profiles/pixel_player?*', route => route.fulfill({
    json: {
      profile: { id: uid, username: 'pixel_player', created_at: '2026-10-01T00:00:00Z' },
      heatmap: {
        mode: 'rolling', year: null, rangeStart: '2026-01-01', rangeEnd: '2026-12-10',
        availableYears: [2026],
        summary: { totalActivities: 0, totalRuns: 0, totalCodeSaves: 0, totalWhiteboardSaves: 0, activeDays: 0, currentStreak: 0, longestStreak: 0 },
        days: [],
      },
      solutions: [],
      templates: [],
      whiteboards: [],
      posts: [posts[0]],
    },
  }));

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/forum');

  await expect(page.getByRole('heading', { name: 'Queries & Blogs' })).toBeVisible();
  await expect(page.getByText('NEWEST FIRST')).toBeVisible();

  // Verify newest post appears first
  const titles = page.locator('.forum-card-title');
  await expect(titles).toHaveCount(2);
  await expect(titles.nth(0)).toHaveText('Binary Lifting & LCA Notes');
  await expect(titles.nth(1)).toHaveText('Why is Euler totient multiplicative?');

  // Open New post modal and test live LaTeX preview
  await page.getByRole('button', { name: 'New post' }).click();
  await expect(page.getByRole('dialog', { name: 'Create a forum post' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Post content' }).fill('Sum: $$\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}$$');
  await expect(page.locator('.math-editor-preview .katex')).toHaveCount(1);
  await page.getByRole('button', { name: 'Cancel' }).click();

  // Open newest post thread
  await titles.nth(0).click();
  await expect(page).toHaveURL(new RegExp(`/forum/${postNewId}$`));
  await expect(page.locator('.forum-detail-body .katex')).toHaveCount(2);

  // Upvote post
  const voteBtn = page.getByRole('button', { name: 'Upvote post' });
  await voteBtn.click();
  await expect(page.getByRole('button', { name: 'Remove upvote' })).toContainText('4');

  // Post a comment with LaTeX
  await page.getByRole('textbox', { name: 'Write a comment' }).fill('Also note $\\log_2(10^5) \\approx 17$.');
  await page.getByRole('button', { name: 'Post comment' }).click();
  await expect(page.locator('.forum-comment-body .katex')).toHaveCount(2);

  // Visit author's profile and inspect Posts tab
  await page.locator('.forum-detail-meta').getByRole('button', { name: /@pixel_player/ }).click();
  await expect(page).toHaveURL(/\/u\/pixel_player$/);
  await page.getByRole('tab', { name: /Posts/ }).click();
  await expect(page.getByText('Binary Lifting & LCA Notes')).toBeVisible();

  // Mobile layout check
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/forum');
  await expect(page.getByRole('heading', { name: 'Queries & Blogs' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});
