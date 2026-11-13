import type { Passage } from './chapter';
import type { PhotoSlot, PrintSpec, Theme } from './theme';

export const PHOTO_DECISIONS = ['smaller', 'replace', 'accept', 'exclude'] as const;
export type PhotoDecision = (typeof PHOTO_DECISIONS)[number];

export interface BookPhoto {
  assetId: string;
  widthPx: number;
  heightPx: number;
  caption: string;
  /** URL or data URI; the layout does not care which. */
  src: string;
  decision?: { decision: PhotoDecision; note: string };
}

export interface BookChapter {
  button: number;
  title: string;
  passages: Passage[];
  photos: BookPhoto[];
}

export interface BookInput {
  title: string;
  subtitle: string;
  chapters: BookChapter[];
  coverPhoto?: BookPhoto;
}

export type Page =
  | { kind: 'title'; title: string; subtitle: string }
  | { kind: 'chapter-opener'; chapter: number; button: number; title: string; cue: string }
  | { kind: 'text'; chapter: number; button: number; paragraphs: string[] }
  | {
      kind: 'photo';
      chapter: number;
      button: number;
      photo: BookPhoto;
      slot: PhotoSlot;
      ppi: number;
      note: string;
    }
  | { kind: 'blank'; reason: string };

export interface PhotoIssue {
  assetId: string;
  chapter: number;
  ppi: number;
  minPpi: number;
  decision?: PhotoDecision;
}

/** Effective resolution: pixels ÷ placed inches (the lower of width and height, keeping aspect inside the slot). */
export function effectivePpi(widthPx: number, heightPx: number, slot: PhotoSlot): number {
  const scale = Math.min(slot.widthIn / widthPx, slot.heightIn / heightPx);
  return Math.round(1 / scale);
}

/**
 * Lays out the interior: title page, then per chapter an opener with its button number, text pages, photo pages.
 * Every chapter page carries its button number. Blank pages pad to the printer's page multiple.
 * Low-resolution photos without a decision are left out and reported, so print can be blocked.
 */
export function layoutBook(
  book: BookInput,
  theme: Theme,
  spec: PrintSpec,
): { pages: Page[]; photoIssues: PhotoIssue[] } {
  const pages: Page[] = [{ kind: 'title', title: book.title, subtitle: book.subtitle }];
  const photoIssues: PhotoIssue[] = [];
  book.chapters.forEach((ch, i) => {
    const chapter = i + 1;
    pages.push({
      kind: 'chapter-opener',
      chapter,
      button: ch.button,
      title: ch.title,
      cue: theme.audioCue(ch.button),
    });
    let current: string[] = [];
    let words = 0;
    for (const p of ch.passages) {
      const n = p.text.split(/\s+/).filter(Boolean).length;
      if (current.length && words + n > theme.wordsPerPage) {
        pages.push({ kind: 'text', chapter, button: ch.button, paragraphs: current });
        current = [];
        words = 0;
      }
      current.push(p.text);
      words += n;
    }
    if (current.length)
      pages.push({ kind: 'text', chapter, button: ch.button, paragraphs: current });
    for (const photo of ch.photos) {
      const decision = photo.decision?.decision;
      if (decision === 'exclude' || decision === 'replace') continue;
      const slot = decision === 'smaller' ? theme.photo.smaller : theme.photo.full;
      const ppi = effectivePpi(photo.widthPx, photo.heightPx, slot);
      if (ppi < theme.photo.minPpi) {
        photoIssues.push({
          assetId: photo.assetId,
          chapter,
          ppi,
          minPpi: theme.photo.minPpi,
          decision,
        });
        if (decision !== 'accept') continue; // not printed until someone decides
      }
      pages.push({
        kind: 'photo',
        chapter,
        button: ch.button,
        photo,
        slot,
        ppi,
        note: decision === 'accept' ? photo.decision!.note : '',
      });
    }
  });
  while (pages.length % spec.pageMultiple !== 0)
    pages.push({ kind: 'blank', reason: 'page count multiple' });
  return { pages, photoIssues };
}
