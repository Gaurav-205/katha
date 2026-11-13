import { describe, expect, it } from 'vitest';
import { effectivePpi, layoutBook, type BookInput } from './layout';
import { renderBookHtml } from './render-html';
import { CLASSIC_V1, DEFAULT_PRINT_SPEC } from './theme';

const photo = (
  assetId: string,
  widthPx: number,
  heightPx: number,
  decision?: 'smaller' | 'accept' | 'exclude',
) => ({
  assetId,
  widthPx,
  heightPx,
  caption: '',
  src: `x/${assetId}`,
  ...(decision
    ? { decision: { decision, note: decision === 'accept' ? 'Only copy we have' : '' } }
    : {}),
});
const passages = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `p${i}`,
    text: 'word '.repeat(60).trim(),
    claimIds: ['c'],
    kind: 'narration' as const,
  }));
const book = (photos: ReturnType<typeof photo>[] = []): BookInput => ({
  title: 'Block C',
  subtitle: '2019–2023',
  chapters: [
    { button: 1, title: 'The kettle', passages: passages(5), photos },
    { button: 2, title: 'Maggi', passages: passages(1), photos: [] },
  ],
});

describe('layoutBook', () => {
  it('pads the interior to the page multiple and puts the button number on every chapter page', () => {
    const { pages } = layoutBook(book([photo('hi', 2400, 1800)]), CLASSIC_V1, DEFAULT_PRINT_SPEC);
    expect(pages.length % DEFAULT_PRINT_SPEC.pageMultiple).toBe(0);
    const chapterPages = pages.filter((p) => p.kind !== 'title' && p.kind !== 'blank');
    expect(chapterPages.every((p) => 'button' in p && p.button > 0)).toBe(true);
    expect(pages.filter((p) => p.kind === 'text' && p.chapter === 1)).toHaveLength(3); // 60-word passages, at most 170 words per page, never split
    const html = renderBookHtml(pages, CLASSIC_V1, DEFAULT_PRINT_SPEC, 'print');
    expect((html.match(/class="foot"><span class="button">1</g) ?? []).length).toBe(
      chapterPages.filter((p) => 'button' in p && p.button === 1).length,
    );
    expect(html).toContain('@page { size: 8.236220472440944in 8.236220472440944in');
  });

  it('a low-resolution photo is held back until someone decides, and the decision changes the layout', () => {
    expect(effectivePpi(640, 480, CLASSIC_V1.photo.full)).toBe(100);
    const none = layoutBook(book([photo('lo', 640, 480)]), CLASSIC_V1, DEFAULT_PRINT_SPEC);
    expect(none.photoIssues).toEqual([
      { assetId: 'lo', chapter: 1, ppi: 100, minPpi: 200, decision: undefined },
    ]);
    expect(none.pages.some((p) => p.kind === 'photo')).toBe(false);
    const smaller = layoutBook(
      book([photo('lo', 800, 600, 'smaller')]),
      CLASSIC_V1,
      DEFAULT_PRINT_SPEC,
    );
    expect(smaller.photoIssues).toEqual([]); // 800 px over 3.6 in = 222 ppi
    const accepted = layoutBook(
      book([photo('lo', 640, 480, 'accept')]),
      CLASSIC_V1,
      DEFAULT_PRINT_SPEC,
    );
    expect(accepted.pages.find((p) => p.kind === 'photo')).toMatchObject({
      note: 'Only copy we have',
    });
    expect(
      layoutBook(book([photo('lo', 640, 480, 'exclude')]), CLASSIC_V1, DEFAULT_PRINT_SPEC)
        .photoIssues,
    ).toEqual([]);
  });

  it('is deterministic and escapes text', () => {
    const b = book();
    b.chapters[0]!.passages[0]!.text = '<script>alert(1)</script>';
    const a = renderBookHtml(
      layoutBook(b, CLASSIC_V1, DEFAULT_PRINT_SPEC).pages,
      CLASSIC_V1,
      DEFAULT_PRINT_SPEC,
      'screen',
    );
    expect(a).toBe(
      renderBookHtml(
        layoutBook(b, CLASSIC_V1, DEFAULT_PRINT_SPEC).pages,
        CLASSIC_V1,
        DEFAULT_PRINT_SPEC,
        'screen',
      ),
    );
    expect(a).not.toContain('<script>');
  });
});
