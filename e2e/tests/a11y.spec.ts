import { expect, test, type Page } from '@playwright/test';
import { createBookAndInvite, uniqueEmail } from './helpers';

/**
 * M11 accessibility pass without extra tooling: on each screen at phone width, every form control and button has an
 * accessible name, images have alt text, there is one h1, touch targets are at least 44 px, nothing scrolls sideways.
 */
async function audit(page: Page) {
  await page.getByRole('heading', { level: 1 }).first().waitFor(); // not while a screen is still loading
  return page.evaluate(() => {
    const problems: string[] = [];
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
    };
    const name = (el: Element) => {
      const aria = el.getAttribute('aria-label') ?? '';
      const labelledBy = el.getAttribute('aria-labelledby');
      const byId = labelledBy ? (document.getElementById(labelledBy)?.textContent ?? '') : '';
      const id = el.getAttribute('id');
      const label =
        (id && document.querySelector(`label[for="${id}"]`)?.textContent) ||
        el.closest('label')?.textContent ||
        '';
      return (
        aria ||
        byId ||
        label ||
        (el as HTMLElement).innerText ||
        el.getAttribute('title') ||
        ''
      ).trim();
    };
    for (const el of document.querySelectorAll('input, textarea, select')) {
      if ((el as HTMLInputElement).type === 'hidden') continue;
      if (!name(el))
        problems.push(
          `unlabelled ${el.tagName.toLowerCase()} ${(el as HTMLInputElement).type ?? ''}`,
        );
    }
    for (const el of document.querySelectorAll('button, a[href]')) {
      if (!visible(el)) continue;
      if (!name(el)) problems.push(`nameless ${el.tagName.toLowerCase()}`);
      const r = el.getBoundingClientRect();
      if (r.height < 44 && !el.closest('p, li, span'))
        problems.push(`small target "${name(el).slice(0, 30)}" ${Math.round(r.height)}px`);
    }
    for (const img of document.querySelectorAll('img'))
      if (!img.hasAttribute('alt')) problems.push('image without alt');
    if (document.querySelectorAll('h1').length !== 1)
      problems.push(`${document.querySelectorAll('h1').length} h1 elements`);
    if (document.documentElement.scrollWidth > window.innerWidth)
      problems.push(`horizontal scroll ${document.documentElement.scrollWidth}px`);
    return problems;
  });
}

test('every main screen passes the basic accessibility checks at 390 px', async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await (
    await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true })
  ).newPage();
  const results: Record<string, string[]> = {};
  await page.goto('/');
  await page.getByRole('heading', { name: /Six chapters/ }).scrollIntoViewIfNeeded(); // the photo pile loads when it is near
  await expect(page.getByRole('group', { name: /Pictures from the sample/ })).toBeVisible();
  results['landing'] = await audit(page);
  await page.goto('/sample');
  results['sample'] = await audit(page);
  await page.goto('/sign-in');
  results['sign in'] = await audit(page);

  await createBookAndInvite(page, uniqueEmail('a11y'), 'Accessible book', uniqueEmail('friend'));
  results['people and invitations'] = await audit(page);
  const book = page.url().replace(/\/people$/, '');
  for (const [label, path] of [
    ['book home', ''],
    ['timeline', '/timeline'],
    ['outline', '/outline'],
    ['edition', '/edition'],
    ['order', '/order'],
  ] as const) {
    await page.goto(book + path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    results[label] = await audit(page);
  }
  await page.goto(`${book}/memories/new`);
  await expect(page.getByRole('heading', { name: 'Add a memory' })).toBeVisible();
  results['add a memory'] = await audit(page);
  await page.goto('/books/new');
  results['create a book'] = await audit(page);
  await page.goto('/request');
  results['request a book'] = await audit(page);
  await page.goto('/welcome');
  expect(results).toEqual(Object.fromEntries(Object.keys(results).map((k) => [k, []])));
});

test('sign-in works with the keyboard only', async ({ page }) => {
  await page.goto('/sign-in');
  await page.getByRole('heading', { level: 1 }).waitFor(); // the page has loaded
  // Skip link, brand, two header links, then the field.
  for (let i = 0; i < 5; i++) await page.keyboard.press('Tab');
  await expect(page.getByLabel('Email address')).toBeFocused();
});
