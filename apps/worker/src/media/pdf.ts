import { chromium, type Browser } from 'playwright-core';

/**
 * Chromium's PDF printer differs between runs only in /CreationDate and /ModDate. Replacing them with a fixed date
 * of the same length keeps every byte offset valid and makes the output byte-identical for the same HTML.
 */
export function normalisePdf(pdf: Uint8Array): Uint8Array {
  const s = Buffer.from(pdf)
    .toString('latin1')
    .replace(
      /\/(CreationDate|ModDate) \(D:\d{14}[+-]\d{2}'\d{2}'\)/g,
      (_m, k: string) => `/${k} (D:20000101000000+00'00')`,
    );
  return new Uint8Array(Buffer.from(s, 'latin1'));
}

let browser: Browser | null = null;

/** Prints HTML that sets its own @page size (trim + bleed) to PDF. */
export async function htmlToPdf(html: string): Promise<Uint8Array> {
  browser ??= await chromium.launch();
  // The page holds other people's text. No scripts, and nothing may be fetched: photos are already inside the HTML.
  const context = await browser.newContext({ javaScriptEnabled: false, offline: true });
  await context.route(/^(?!data:|about:)/, (r) => r.abort());
  const page = await context.newPage();
  try {
    await page.setContent(html, { waitUntil: 'load' });
    return normalisePdf(await page.pdf({ preferCSSPageSize: true, printBackground: true }));
  } finally {
    await context.close();
  }
}

export async function closePdfBrowser() {
  await browser?.close();
  browser = null;
}
