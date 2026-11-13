import { expect, test } from '@playwright/test';

test('app shell loads and reports server health', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'StoryBook' })).toBeVisible();
  await expect(page.getByTestId('health')).toHaveText('Server and database are up.');
  await page.getByRole('link', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});
