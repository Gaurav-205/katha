import { expect, test, type Page } from '@playwright/test';
import { createBookAndInvite, uniqueEmail } from './helpers';

/** Every visible text on the page with less than WCAG AA contrast against the colours behind it. */
function lowContrast(): string[] {
  const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const rgba = (css: string) => {
    pen.clearRect(0, 0, 1, 1);
    pen.fillStyle = css;
    pen.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data;
    return [r!, g!, b!, a! / 255];
  };
  const over = (top: number[], under: number[]) =>
    [0, 1, 2].map((i) => top[i]! * top[3]! + under[i]! * (1 - top[3]!)).concat(1);
  const luminance = (c: number[]) => {
    const [r, g, b] = c.slice(0, 3).map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const found: string[] = [];
  for (const el of document.querySelectorAll('body *')) {
    const text = [...el.childNodes]
      .filter((n) => n.nodeType === Node.TEXT_NODE)
      .map((n) => n.textContent!.trim())
      .join('');
    if (!text || !el.getBoundingClientRect().width) continue;
    if (el.closest('.visually-hidden, .skip, :disabled, [aria-disabled=true], script, style'))
      continue;
    const layers: number[][] = [];
    for (let e: Element | null = el; e; e = e.parentElement)
      layers.unshift(rgba(getComputedStyle(e).backgroundColor));
    const behind = layers.reduce((under, top) => over(top, under), [255, 255, 255, 1]);
    const style = getComputedStyle(el);
    const [hi, lo] = [luminance(over(rgba(style.color), behind)), luminance(behind)].sort(
      (a, b) => b - a,
    );
    const ratio = (hi! + 0.05) / (lo! + 0.05);
    if (ratio < (parseFloat(style.fontSize) >= 24 ? 3 : 4.5))
      found.push(`${ratio.toFixed(2)} "${text.slice(0, 40)}"`);
  }
  return found;
}

async function check(page: Page, paths: string[]) {
  const low: string[] = [];
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    for (const path of paths) {
      await page.goto(path);
      await page.getByRole('heading', { level: 1 }).waitFor();
      await page.waitForTimeout(300); // colours fade in
      low.push(...(await page.evaluate(lowContrast)).map((l) => `${colorScheme} ${path}: ${l}`));
    }
  }
  expect(low).toEqual([]);
}

test('public pages: all text has enough contrast in light and dark', async ({ page }) => {
  await check(page, ['/', '/sample', '/sign-in']);
});

test('member pages: all text has enough contrast in light and dark', async ({ page }) => {
  test.setTimeout(60_000);
  await createBookAndInvite(page, uniqueEmail('con'), 'Contrast book', uniqueEmail('friend'));
  const book = new URL(page.url()).pathname.replace(/\/people$/, '');
  await check(page, [
    book,
    ...['/people', '/memories/new', '/timeline', '/order', '/edition'].map((p) => book + p),
    '/books/new',
    '/request',
  ]);
});
