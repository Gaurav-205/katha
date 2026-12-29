import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { useSearchParams } from 'react-router';
import {
  APP_NAME,
  CLASSIC_V1,
  DEFAULT_PRINT_SPEC,
  layoutBook,
  renderBookHtml,
  type Page,
} from '@storybook/shared';
import ChapterRail from '../components/reactbits/ChapterRail';
import { SAMPLE_NOTICE, sampleBook } from '../sample/block-c';
import '../styles/landing.css';

const WIDE = '(min-width: 860px)';
const useWide = () =>
  useSyncExternalStore(
    (changed) => {
      const m = matchMedia(WIDE);
      m.addEventListener('change', changed);
      return () => m.removeEventListener('change', changed);
    },
    () => matchMedia(WIDE).matches,
  );

/** The sample book. Public: no account, no API call. */
export function Sample() {
  const wide = useWide();
  const [params] = useSearchParams();
  const chapter = Number(params.get('chapter')) || 0;
  useEffect(() => {
    document.title = `${sampleBook.title}: sample book`;
    return () => {
      document.title = APP_NAME;
    };
  }, []);
  return wide ? <Pages chapter={chapter} /> : <Reading chapter={chapter} />;
}

/** Phones: the same words and pictures at a size you can read. A printed page would shrink to 6px text. */
function Reading({ chapter }: { chapter: number }) {
  useEffect(() => {
    document.getElementById(`chapter-${chapter}`)?.scrollIntoView();
  }, [chapter]);
  return (
    <article className="reading" aria-labelledby="sample-title">
      <h1 id="sample-title">{sampleBook.title}</h1>
      <p className="lede">{sampleBook.subtitle}</p>
      <p className="muted">{SAMPLE_NOTICE}</p>
      {sampleBook.chapters.map((c) => (
        <section key={c.button} id={`chapter-${c.button}`} aria-labelledby={`title-${c.button}`}>
          <h2 id={`title-${c.button}`}>
            <span className="book-button">{c.button}</span> {c.title}
          </h2>
          {c.photos.map((p) => (
            <figure key={p.assetId}>
              <img src={p.src} width={p.widthPx} height={p.heightPx} alt="" />
              <figcaption className="muted">{p.caption}</figcaption>
            </figure>
          ))}
          {c.passages.map((p) => (
            <p key={p.id}>{p.text}</p>
          ))}
        </section>
      ))}
      <p className="muted">
        In a printed book, each number is a button that plays your own voice notes.
      </p>
      <Button label="Request your book" variant="primary" size="lg" href="/request" />
    </article>
  );
}

const openers = (pages: Page[]) =>
  pages.flatMap((p, i) =>
    p.kind === 'chapter-opener' ? [{ title: p.title, start: i, number: p.button }] : [],
  );

/** Wide screens: the printed pages, laid out by the same code that makes the print files. */
function Pages({ chapter }: { chapter: number }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [page, setPage] = useState(0);
  const { pages, html, chapters } = useMemo(() => {
    const out = layoutBook(sampleBook, CLASSIC_V1, DEFAULT_PRINT_SPEC);
    return {
      pages: out.pages,
      html: renderBookHtml(out.pages, CLASSIC_V1, DEFAULT_PRINT_SPEC, 'screen', SAMPLE_NOTICE),
      chapters: [{ title: 'Title page', start: 0, number: 0 }, ...openers(out.pages)],
    };
  }, []);

  const pageElements = () => [
    ...(frame.current?.contentDocument?.querySelectorAll<HTMLElement>('.page') ?? []),
  ];
  const show = (index: number) => {
    setPage(index);
    const banner = 48;
    // Not scrollIntoView: that would also scroll the page around the frame.
    const top = pageElements()[index]?.offsetTop;
    if (top !== undefined) frame.current?.contentWindow?.scrollTo({ top: top - banner });
  };

  // Scripts are off inside the frame, so the page around it does the listening.
  function onLoad() {
    const win = frame.current?.contentWindow;
    if (!win) return;
    const start = chapters.find((c) => c.number > 0 && c.number === chapter);
    if (start) show(start.start);
    win.addEventListener(
      'scroll',
      () => {
        const middle = win.innerHeight / 2;
        const at = pageElements().findIndex((el) => el.getBoundingClientRect().bottom > middle);
        if (at >= 0) setPage(at);
      },
      { passive: true },
    );
  }

  return (
    <section aria-labelledby="sample-title" className="sample">
      <div className="sample-side">
        <h1 id="sample-title">{sampleBook.title}</h1>
        <p>{SAMPLE_NOTICE}</p>
        <ChapterRail
          chapters={chapters}
          duration={pages.length - 1}
          value={page}
          onChange={(p) => show(Math.round(p))}
          format={(p) => String(Math.round(p) + 1)}
          ariaLabel="Page"
          showPreview={false}
          accentColor="var(--color-accent)"
          surfaceColor="var(--color-background-surface)"
          inkColor="var(--color-text-primary)"
        />
        <p className="muted">
          In a printed book, each number is a button that plays your own voice notes.
        </p>
        <Button label="Request your book" variant="primary" href="/request" />
      </div>
      <iframe
        ref={frame}
        className="proof-frame"
        title="Sample book"
        srcDoc={html}
        sandbox="allow-same-origin"
        onLoad={onLoad}
      />
    </section>
  );
}
