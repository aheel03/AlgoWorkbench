import { expect, test } from '@playwright/test';
import { calculate, chooseMod, powerMod, primeLabel } from '../../src/contestMath';

test('contest arithmetic handles composite moduli, large integers and invalid inputs', () => {
  expect(chooseMod(100n, 50n, 1000n)).toBe(256n);
  expect(chooseMod(20002n, 10001n, 2n)).toBe(0n);
  expect(chooseMod(5n, 6n, 17n)).toBe(0n);
  expect(powerMod(-3n, 3n, 7n)).toBe(1n);
  expect(powerMod(123n, 0n, 1n)).toBe(0n);
  expect(() => powerMod(3n, 1n, 0n)).toThrow();
  expect(primeLabel('18446744073709551557')).toBe('Prime');
  expect(primeLabel('341550071728321')).toBe('Composite');
  expect(() => primeLabel('18446744073709551616')).toThrow();
  expect(calculate('-2^2 + 2^3^2')).toBe('508');
  expect(calculate('(1.5e2 - 50) * 2^-1')).toBe('50');
  expect(calculate('9007199254740991')).toBe('9007199254740991');
  for (const invalid of ['1/0', '2+', '(1+1', '2 3']) expect(() => calculate(invalid)).toThrow();
});

test('all six tools are reachable on mobile and update results inline', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/tools');
  for (const [name, route] of [
    ['Formula list', 'formulas'], ['Time complexity', 'time-complexity'], ['Prime checker', 'prime-checker'],
    ['nCr mod', 'ncr-mod'], ['Binary exponentiation', 'binary-exponentiation'], ['General calculator', 'calculator'],
  ]) {
    await page.getByRole('link', { name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp('/tools/' + route + '$'));
    const tool = page.locator('.contest-tool');
    await expect(tool.getByRole('heading', { name, exact: true })).toBeVisible();
    if (route === 'formulas' || route === 'time-complexity') {
      await expect(tool.getByRole('table').first()).toBeVisible();
      await tool.getByRole('navigation').getByRole('link').last().click();
    } else if (route === 'prime-checker') {
      await tool.getByLabel('Numbers').fill('17 12 1 wrong');
      for (const text of ['Prime', 'Composite', 'Not prime']) await expect(tool.getByText(text, { exact: true })).toBeVisible();
      await expect(tool.getByText(/Enter a whole number/)).toBeVisible();
    } else {
      const values = route === 'calculator' ? ['(8-2)^2'] : ['10', '3', '7'];
      for (let i = 0; i < values.length; i++) await tool.getByRole('textbox').nth(i).fill(values[i]);
      await expect(tool.locator('output')).toHaveText(route === 'calculator' ? '36' : route === 'ncr-mod' ? '1' : '6');
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
    await page.locator('.breadcrumbs').getByRole('link', { name: 'Tools' }).click();
  }
});
