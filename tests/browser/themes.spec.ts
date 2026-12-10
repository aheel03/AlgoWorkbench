import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('the Online IDE theme is independent and survives reload', async ({ page }) => {
  await page.goto('/');
  const website = page.getByRole('combobox', { name: 'Website theme' });
  const picker = page.getByRole('combobox', { name: 'Editor theme' });
  const editor = page.locator('.code-panel .cm-editor');
  await website.selectOption('parchment');
  for (const [theme, background, foreground] of [
    ['light', 'rgb(251, 252, 254)', 'rgb(25, 36, 52)'],
    ['dark', 'rgb(21, 24, 32)', 'rgb(232, 233, 237)'],
    ['evergreen', 'rgb(16, 40, 32)', 'rgb(237, 246, 233)'],
    ['cobalt2', 'rgb(25, 53, 73)', 'rgb(243, 247, 251)'],
    ['parchment', 'rgb(252, 247, 234)', 'rgb(53, 41, 30)'],
  ]) {
    await picker.selectOption(theme);
    await expect(editor).toHaveCSS('background-color', background);
    await expect(editor.locator('.cm-line').first()).toHaveCSS('color', foreground);
    await expect(website).toHaveValue('parchment');
  }
  await website.selectOption('dark');
  await picker.selectOption('light');
  const input = editor.locator('.cm-content');
  await input.focus();
  await expect(input).toHaveCSS('color', 'rgb(25, 36, 52)');
  await input.press('ControlOrMeta+f');
  await expect(editor.locator('.cm-panels')).toHaveCSS('background-color', 'rgb(240, 243, 247)');
  await expect(editor.getByRole('textbox', { name: 'Find' })).toHaveCSS('color', 'rgb(25, 36, 52)');
  await editor.getByRole('textbox', { name: 'Find' }).press('Escape');
  await picker.selectOption('cobalt2');
  await website.selectOption('light');
  await page.reload();
  await expect(picker).toHaveValue('cobalt2');
  await expect(editor).toHaveCSS('background-color', 'rgb(25, 53, 73)');
  await page.getByRole('button', { name: /Stress Lab/ }).click();
  await expect(page.locator('.cm-editor:visible').first()).toHaveCSS('background-color', 'rgb(251, 252, 254)');
  await page.getByRole('button', { name: /^Online IDE/ }).click();
  await picker.selectOption('');
  await expect(editor).toHaveCSS('background-color', 'rgb(251, 252, 254)');
});

test('workspace themes persist on deep links and carry through editors, graphs and exports', async ({ page }) => {
  await page.goto('/');
  const picker = page.getByRole('combobox', { name: 'Website theme' });
  for (const [name, background, editor, canvas] of [
    ['cobalt2', '#193549', 'rgb(25, 53, 73)', '#193549'],
    ['evergreen', '#10251f', 'rgb(16, 40, 32)', '#102820'],
    ['parchment', '#f5efdf', 'rgb(252, 247, 234)', '#fcf7ea'],
  ]) {
    await picker.selectOption(name);
    await expect(page.locator('.code-panel .cm-editor')).toHaveCSS('background-color', editor);
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', background);
    await page.goto('/tools/graph');
    await expect(picker).toHaveValue(name);
    await expect(page.locator('.ge-canvas-wrap')).toHaveCSS('background-color', editor);
    const exported = page.waitForEvent('download');
    await page.getByRole('combobox', { name: 'Export graph' }).selectOption('svg');
    expect(await readFile((await (await exported).path())!, 'utf8')).toContain(canvas);
    await page.getByRole('button', { name: /^Online IDE/ }).click();
  }
});
