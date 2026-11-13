import { expect, test } from '@playwright/test';

test('app shell loads, API and database are up', async ({ page, request }) => {
  const health = await request.get('http://127.0.0.1:8787/health');
  expect(await health.json()).toEqual({ ok: true, db: true });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'StoryBook' })).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test('signed-out visitors are sent to sign in, and unknown pages say so', async ({ page }) => {
  await page.goto('/books/new');
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fbooks%2Fnew/);
  await page.goto('/nope');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
});
