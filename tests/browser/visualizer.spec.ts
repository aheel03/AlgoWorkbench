import { test, expect } from '@playwright/test';

test('algorithm visualizer steps through DFS, BST and centroid decomposition', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/visualizer');
  await expect(page.getByRole('img', { name: /Depth-first search, step 1 of/ })).toBeVisible();

  await page.getByRole('textbox', { name: 'Algorithm input' }).fill('1 2\n1 3\n2 4\n3 4');
  await expect(page.locator('[data-vz-node]')).toHaveCount(4);
  await page.getByRole('button', { name: 'Last step' }).click();
  await expect(page.getByRole('status')).toContainText('1 → 2 → 4 → 3');
  await expect(page.locator('.vz-edge.status-back')).toHaveCount(1);
  await page.getByRole('button', { name: 'First step' }).click();
  await page.getByRole('button', { name: 'Next step' }).click();
  await expect(page.locator('.vz-code li.active')).toHaveCount(1);

  await page.getByLabel('Directed edges').check();
  await page.getByRole('textbox', { name: 'Algorithm input' }).fill('1 2\n1 2');
  await expect(page.getByRole('alert')).toContainText('duplicate');

  await page.getByRole('button', { name: 'Binary search tree' }).click();
  await page.getByRole('textbox', { name: 'Algorithm input' }).fill('5 3 8\ninorder');
  await page.getByRole('button', { name: 'Last step' }).click();
  await expect(page.getByRole('status')).toContainText('Done: 3 node(s)');

  await page.getByRole('button', { name: 'Centroid decomposition' }).click();
  await page.getByRole('button', { name: 'Last step' }).click();
  await expect(page.locator('.visualizer-page [data-status="centroid"]')).toHaveCount(12);
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByRole('button', { name: 'Pause' }).or(page.getByRole('button', { name: 'Play' }))).toBeVisible();
});

test('visualizer is reachable from the sidebar and fits a phone viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: /^Tools/ }).click();
  await expect(page).toHaveURL(/\/tools$/);
  await page.getByRole('link', { name: 'Algo Visualizer' }).click();
  await expect(page).toHaveURL(/\/tools\/visualizer$/);
  await page.reload();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Tools', exact: true })).toBeVisible();
  await page.goForward();
  await expect(page.locator('[data-vz-node]').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});
