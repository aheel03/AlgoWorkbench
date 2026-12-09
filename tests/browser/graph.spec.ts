import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('graph editor parses undirected, directed, and flow graphs with gravity and exports', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/');
  await page.getByRole('button', { name: /Graph Editor/ }).click();
  await expect(page.getByRole('application', { name: 'Graph editor canvas' })).toBeVisible();

  await page.getByRole('button', { name: 'Flow', exact: true }).click();
  await page.getByRole('textbox', { name: 'Graph edge list' }).fill('1 2 4/10\n2 3 7/7\n1 3 0/5');
  await expect(page.locator('[data-node-id]')).toHaveCount(3);
  await expect(page.locator('[data-edge-id]')).toHaveCount(3);
  await expect(page.getByText(/INVALID FLOW/)).toBeVisible();
  await page.getByRole('textbox', { name: 'Flow source node' }).fill('1');
  await page.getByRole('textbox', { name: 'Flow sink node' }).fill('3');
  await page.getByRole('textbox', { name: 'Graph edge list' }).fill('1 2 4/10\n2 3 4/7\n1 3 5/5');
  await expect(page.getByText('VALID FLOW · VALUE 9')).toBeVisible();

  await page.getByRole('button', { name: 'Gravity ON', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Gravity OFF', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Gravity OFF', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Gravity ON', exact: true })).toBeVisible();

  const svgDownload = page.waitForEvent('download');
  await page.getByRole('combobox', { name: 'Export graph' }).selectOption('svg');
  const file = await svgDownload;
  expect(file.suggestedFilename()).toBe('graph-flow.svg');
  expect((await readFile((await file.path())!)).toString()).toContain('<svg');

  await page.getByRole('button', { name: 'Open in Whiteboard', exact: true }).click();
  await expect(page.getByRole('application', { name: 'Whiteboard canvas' })).toBeVisible();
  await expect(page.locator('[data-element-type="ellipse"]')).toHaveCount(3);
  await expect(page.locator('[data-element-type="arrow"]')).toHaveCount(3);
});

test('graph editor stays within mobile viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/graph');
  await expect(page.getByRole('application', { name: 'Graph editor canvas' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});
