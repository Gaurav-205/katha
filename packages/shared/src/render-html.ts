import type { BookInput, Page } from './layout';
import { MM_PER_IN, type PrintSpec, type Theme } from './theme';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inch = (mm: number) => mm / MM_PER_IN;

function pageBody(p: Page): string {
  switch (p.kind) {
    case 'title':
      return `<div class="center"><h1>${esc(p.title)}</h1><p class="sub">${esc(p.subtitle)}</p></div>`;
    case 'chapter-opener':
      return `<div class="center"><p class="num">Chapter ${p.chapter}</p><h2>${esc(p.title)}</h2><p class="cue"><span class="button">${p.button}</span> ${esc(p.cue)}</p></div>`;
    case 'text':
      return p.paragraphs.map((t) => `<p>${esc(t)}</p>`).join('');
    case 'photo':
      return `<figure style="width:${p.slot.widthIn}in;height:${p.slot.heightIn}in"><img src="${esc(p.photo.src)}" alt="${esc(p.photo.caption || 'Photo')}"/>${p.photo.caption ? `<figcaption>${esc(p.photo.caption)}</figcaption>` : ''}</figure>`;
    case 'blank':
      return '';
  }
}

const footer = (p: Page) =>
  'button' in p ? `<div class="foot"><span class="button">${p.button}</span></div>` : '';

/**
 * One HTML document for both uses. `print`: exact trim + bleed page boxes for Chromium's PDF printer.
 * `screen`: the same pages scaled to the viewer's width (phone friendly), marked as a proof.
 * No timestamps or random ids, so the same input gives the same document.
 */
export function renderBookHtml(
  pages: Page[],
  theme: Theme,
  spec: PrintSpec,
  mode: 'print' | 'screen',
  notice = 'Screen proof: colours and sizes are approximate. The printed book uses the print files.',
): string {
  const bleed = inch(spec.bleedMm);
  const pageW = spec.trimWidthIn + 2 * bleed;
  const pageH = spec.trimHeightIn + 2 * bleed;
  const pad = bleed + inch(spec.safeMm);
  const unit =
    mode === 'print'
      ? (v: number) => `${v}in`
      : (v: number) => `${((v / pageW) * 100).toFixed(4)}cqw`;
  const css = `
  @page { size: ${pageW}in ${pageH}in; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: ${mode === 'screen' ? '#e7e2da' : theme.colours.paper}; }
  .wrap { ${mode === 'screen' ? 'max-width: 720px; margin: 0 auto; padding: 8px; display: grid; gap: 12px;' : ''} }
  .page { position: relative; overflow: hidden; background: ${theme.colours.paper}; color: ${theme.colours.ink};
    font-family: ${theme.fonts.body}; font-size: ${mode === 'print' ? `${theme.bodySizePt}pt` : unit(theme.bodySizePt / 72)}; line-height: 1.45;
    padding: ${unit(pad)};
    ${mode === 'print' ? `width: ${pageW}in; height: ${pageH}in; page-break-after: always;` : 'width: 100%; aspect-ratio: ' + pageW + ' / ' + pageH + '; box-shadow: 0 1px 4px #0003;'} }
  ${mode === 'screen' ? '.wrap { container-type: inline-size; }' : ''}
  .page p { margin: 0 0 0.8em; }
  .center { height: 100%; display: flex; flex-direction: column; justify-content: center; text-align: center; }
  h1 { font-family: ${theme.fonts.heading}; font-size: 2.6em; margin: 0; }
  h2 { font-family: ${theme.fonts.heading}; font-size: 2em; margin: 0.2em 0; }
  .sub, .num { color: ${theme.colours.accent}; }
  .cue { margin-top: 1.5em; }
  .button { display: inline-flex; align-items: center; justify-content: center; width: 2em; height: 2em; border-radius: 50%;
    background: ${theme.colours.accent}; color: ${theme.colours.paper}; font-weight: bold; }
  .foot { position: absolute; bottom: ${unit(pad / 2)}; left: 0; right: 0; text-align: center; font-size: 0.8em; }
  figure { margin: 0 auto; display: flex; flex-direction: column; align-items: center; justify-content: center; ${mode === 'screen' ? 'width: 100% !important; height: auto !important;' : ''} }
  figure img { max-width: 100%; max-height: 90%; object-fit: contain; }
  figcaption { font-size: 0.85em; margin-top: 0.5em; text-align: center; }
  .proof { position: sticky; top: 0; z-index: 1; background: #fef3c7; color: #78350f; font: 14px system-ui, sans-serif; padding: 6px 10px; text-align: center; }`;
  const body = pages
    .map(
      (p, i) =>
        `<section class="page page-${p.kind}" data-page="${i + 1}" ${'button' in p ? `data-button="${p.button}"` : ''}>${pageBody(p)}${footer(p)}</section>`,
    )
    .join('\n');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Book</title><style>${css}</style></head><body>${
    mode === 'screen' ? `<div class="proof">${esc(notice)}</div>` : ''
  }<div class="wrap">${body}</div></body></html>`;
}

/** Cover: back, spine, front on one sheet with bleed. Spine width is a placeholder until the printer's sheet (TBD-09). */
export function renderCoverHtml(
  book: BookInput,
  interiorPages: number,
  theme: Theme,
  spec: PrintSpec,
): string {
  const bleed = inch(spec.bleedMm);
  const spine = inch(interiorPages * spec.spineMmPerPage);
  const w = 2 * spec.trimWidthIn + spine + 2 * bleed;
  const h = spec.trimHeightIn + 2 * bleed;
  const panel = `width:${spec.trimWidthIn}in;height:${h}in;padding:${bleed + inch(spec.safeMm)}in;`;
  const cover = book.coverPhoto
    ? `<img src="${esc(book.coverPhoto.src)}" alt="" style="max-width:100%;max-height:55%;object-fit:contain"/>`
    : '';
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  @page { size: ${w}in ${h}in; margin: 0; } body { margin: 0; }
  .sheet { display: flex; width: ${w}in; height: ${h}in; background: ${theme.colours.paper}; color: ${theme.colours.ink}; font-family: ${theme.fonts.heading}; }
  .back, .front { ${panel} display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; }
  .back { padding-left: ${bleed + inch(spec.safeMm)}in; }
  .spine { width: ${spine}in; height: ${h}in; background: ${theme.colours.accent}; }
  h1 { font-size: 30pt; margin: 0.4em 0 0; } p { color: ${theme.colours.accent}; }
  </style></head><body><div class="sheet"><div class="back"><p>${esc(book.subtitle)}</p></div><div class="spine"></div><div class="front">${cover}<h1>${esc(book.title)}</h1></div></div></body></html>`;
}
