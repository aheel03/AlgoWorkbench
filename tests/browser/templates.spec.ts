import { test, expect, type Page } from '@playwright/test';

const id = '44444444-4444-4444-8444-444444444444';
const sample = { id, title: 'Disjoint Set Union', description: 'Path compression and union by size.', language: 'cpp', category: 'Graphs', tags: ['dsu', 'connectivity'], code: 'int find_root(int x) {\n    return parent[x] == x ? x : parent[x] = find_root(parent[x]);\n}\n', created_at: '2026-12-08T12:00:00Z', updated_at: '2026-12-08T12:00:00Z' };

async function signedIn(page: Page) {
  await page.addInitScript(() => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const token = [btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' })), btoa(JSON.stringify({ sub: '11111111-1111-4111-8111-111111111111', exp, role: 'authenticated' })), 'test-signature'].join('.');
    localStorage.setItem('sb-hlgkzndgvyumoxnsaozl-auth-token', JSON.stringify({ access_token: token, refresh_token: 'test-token', token_type: 'bearer', expires_at: exp, expires_in: 3600, user: { id: '11111111-1111-4111-8111-111111111111', aud: 'authenticated', role: 'authenticated', email: 'player@example.com', created_at: new Date().toISOString(), app_metadata: { provider: 'email' }, user_metadata: { username: 'vault_tester' } } }));
  });
}
async function mockVault(page: Page, initial: typeof sample[] = []) {
  let rows = structuredClone(initial);
  await page.route('**/api/templates**', async route => {
    const url = new URL(route.request().url()); const pathId = url.pathname.split('/')[3]; const method = route.request().method();
    if (method === 'POST' || method === 'PATCH') {
      const fields = route.request().postDataJSON();
      expect(fields.user_id).toBeUndefined(); expect(route.request().headers().authorization).toContain('Bearer ');
      const row = { ...sample, ...fields, id: pathId || id, updated_at: new Date().toISOString() };
      rows = [...rows.filter(value => value.id !== row.id), row];
      await route.fulfill({ status: method === 'POST' ? 201 : 200, json: row }); return;
    }
    if (method === 'DELETE') { rows = rows.filter(value => value.id !== pathId); await route.fulfill({ status: 204, body: '' }); return; }
    if (pathId) { const row = rows.find(value => value.id === pathId); await route.fulfill({ status: row ? 200 : 404, json: row || { error: 'Template not found.' } }); return; }
    const search = (url.searchParams.get('search') || '').toLowerCase();
    const filtered = rows.filter(row => (!search || [row.title, row.code, row.description, row.category, ...row.tags].join(' ').toLowerCase().includes(search)) && (!url.searchParams.has('language') || row.language === url.searchParams.get('language')) && (!url.searchParams.has('category') || row.category === url.searchParams.get('category')) && (!url.searchParams.has('tag') || row.tags.includes(url.searchParams.get('tag')!)));
    const pageNumber = Number(url.searchParams.get('page') || 1), pageSize = Number(url.searchParams.get('pageSize') || 12);
    const items = filtered.slice((pageNumber - 1) * pageSize, pageNumber * pageSize).map(({ code, ...metadata }) => url.searchParams.get('view') === 'clipboard' ? { ...metadata, code } : metadata);
    await route.fulfill({ json: { items, total: filtered.length, page: pageNumber, pageSize, hasMore: pageNumber * pageSize < filtered.length } });
  });
}

test('guests have a direct vault page with sign-in access', async ({ page }) => {
  await page.goto('/templates');
  await expect(page.getByRole('heading', { name: 'Sign in to use the Template Vault' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Template Vault/ })).toHaveAttribute('aria-current', 'page');
  await page.locator('.template-vault').getByRole('button', { name: 'Sign in / Sign up', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Create your account' })).toBeVisible();
});

test('guests find a public template by tag from the IDE and copy it', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.route('**/api/public/templates?**', route => {
    expect(new URL(route.request().url()).searchParams.get('search')).toBe('sieve');
    return route.fulfill({ json: { items: [{ ...sample, title: 'Primes', username: 'alice', tags: ['sieve'] }], hasMore: false } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Import code' }).click();
  await page.getByRole('searchbox').fill('sieve');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('#sieve')).toBeVisible();
  await dialog.getByRole('button', { name: 'Copy code' }).click();
  expect((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n')).toBe(sample.code);
});

test('saving a public search result adds a private copy to the personal vault', async ({ page }) => {
  await signedIn(page);
  await mockVault(page);
  await page.route('**/api/public/templates?**', route => route.fulfill({ json: { items: [{ ...sample, username: 'alice' }], hasMore: false } }));
  await page.goto('/templates');
  await page.getByRole('button', { name: 'Search public templates' }).click();
  await page.getByRole('searchbox').fill('union');
  const saving = page.waitForRequest(r => r.url().endsWith('/api/templates') && r.method() === 'POST');
  await page.getByRole('button', { name: 'Save to my vault' }).click();
  const copy = (await saving).postDataJSON();
  expect(copy.is_public).toBe(false);
  expect(copy.code).toBe(sample.code);
  expect(copy.id).toBeUndefined();
  await expect(page.getByRole('button', { name: 'Saved to vault' })).toBeDisabled();
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await expect(page.getByRole('button', { name: 'Open template Disjoint Set Union' })).toBeVisible();
});

test('Import code copies the selected vault template for pasting at the cursor', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await signedIn(page);
  await mockVault(page, [sample]);
  await page.goto('/');
  const editor = page.locator('.code-panel .cm-content');
  await editor.fill('// before\n// after');
  await page.getByRole('button', { name: 'Import code' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Disjoint Set Union/ }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboard.replace(/\r\n/g, '\n')).toBe(sample.code);
  await expect(editor).toHaveText('// before// after');
  await editor.focus();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Home');
  await page.keyboard.press('Control+v');
  await expect(editor).toContainText('// beforeint find_root');
  await expect(editor).toContainText('}// after');
});

test('save IDE source as a template, edit it, reopen after reload, and delete', async ({ page }) => {
  await signedIn(page); await mockVault(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Save as template', exact: true }).click();
  await expect(page).toHaveURL(/\/templates$/);
  await expect(page.locator('.vault-editor-panel .cm-content')).toContainText('#include');
  await page.getByRole('textbox', { name: 'Template name', exact: true }).fill('DSU');
  await page.getByLabel('Template category', { exact: true }).fill('Graphs');
  await page.getByRole('textbox', { name: 'Template tags' }).fill('DSU, graph, dsu');
  await page.getByRole('textbox', { name: 'Template notes' }).fill('Almost constant amortized time.');
  await page.locator('.vault-editor-panel .cm-content').fill(sample.code);
  await page.getByRole('button', { name: 'Save template', exact: true }).click();
  await expect(page.getByText('SAVED TO ACCOUNT', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open template DSU', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Template tags' })).toHaveValue('dsu, graph');
  await page.getByRole('textbox', { name: 'Template name', exact: true }).fill('Union Find');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page.getByRole('button', { name: 'Open template Union Find', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('awb-template-11111111-1111-4111-8111-111111111111') || '{}').title)).toBe('Union Find');
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Template name', exact: true })).toHaveValue('Union Find');
  await expect(page.getByText('SAVED TO ACCOUNT', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Delete template', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete template', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'No saved templates', exact: true })).toBeVisible();
});

test('search, language, category and tag filters retrieve saved templates', async ({ page }) => {
  await signedIn(page); await mockVault(page, [sample]);
  await page.goto('/templates');
  await expect(page.getByRole('button', { name: `Open template ${sample.title}`, exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Search templates' }).fill('not found');
  await expect(page.getByRole('heading', { name: 'No matching templates' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Search templates' }).fill('find_root');
  await expect(page.getByRole('button', { name: `Open template ${sample.title}`, exact: true })).toBeVisible();
  await page.getByRole('combobox', { name: 'Filter templates by language' }).selectOption('python');
  await expect(page.getByRole('heading', { name: 'No matching templates' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Filter templates by language' }).selectOption('cpp');
  await page.getByRole('button', { name: 'Graphs', exact: true }).click();
  await expect(page.locator('.vault-active-filters')).toContainText('Graphs');
  await page.getByRole('button', { name: '#dsu', exact: true }).click();
  await expect(page.locator('.vault-active-filters')).toContainText('dsu');
});

test('open a template in the IDE without discarding existing code silently', async ({ page }) => {
  await signedIn(page); await mockVault(page, [sample]);
  await page.goto('/');
  await page.locator('.code-panel .cm-content').fill('// current unsaved solution\nint main() {}');
  await page.getByRole('button', { name: /^Template Vault/ }).click();
  await page.getByRole('button', { name: `Open template ${sample.title}`, exact: true }).click();
  await page.getByRole('button', { name: 'Open in IDE', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Replace IDE code?' })).toBeVisible();
  await page.getByRole('button', { name: 'Keep current code', exact: true }).click();
  await expect(page).toHaveURL(/\/templates$/);
  await page.getByRole('button', { name: 'Open in IDE', exact: true }).click();
  await page.getByRole('button', { name: 'Open template', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('.code-panel .cm-content')).toContainText('find_root');
});

test('vault drafts survive navigation and new templates confirm unsaved changes', async ({ page }) => {
  await signedIn(page); await mockVault(page);
  await page.goto('/templates');
  await page.getByRole('button', { name: 'New template', exact: true }).first().click();
  await page.getByRole('textbox', { name: 'Template name', exact: true }).fill('Draft snippet');
  await page.locator('.vault-editor-panel .cm-content').fill('print(123)');
  await page.getByRole('button', { name: /Stress Lab/ }).click();
  await page.getByRole('button', { name: /^Template Vault/ }).click();
  await expect(page.getByRole('textbox', { name: 'Template name', exact: true })).toHaveValue('Draft snippet');
  await page.getByRole('button', { name: 'New template', exact: true }).first().click();
  await expect(page.getByRole('dialog', { name: 'Discard template edits?' })).toBeVisible();
  await page.getByRole('button', { name: 'Keep editing', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Template name', exact: true })).toHaveValue('Draft snippet');
});

test('template vault adapts to both themes and mobile navigation', async ({ page }) => {
  await signedIn(page); await mockVault(page, [sample]);
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto('/templates');
  await page.getByRole('button', { name: `Open template ${sample.title}`, exact: true }).click();
  await page.screenshot({ path: 'test-results/template-vault-dark.png', fullPage: true });
  await page.getByRole('combobox', { name: 'Website theme' }).selectOption('light');
  await page.mouse.move(2, 2);
  await expect(page.locator('.theme-toggle')).toHaveCSS('background-color', 'rgb(240, 243, 247)');
  await page.screenshot({ path: 'test-results/template-vault-light.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  await page.screenshot({ path: 'test-results/template-vault-mobile.png', fullPage: true });
});
