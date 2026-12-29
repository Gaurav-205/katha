import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import {
  DEFAULT_PRINT_SPEC,
  getTheme,
  layoutBook,
  renderBookHtml,
  type BookInput,
  type PhotoDecision,
} from '@storybook/shared';
import { apiFetch } from '../lib/api';
import { useProfile } from '../lib/session';
import { supabase } from '../lib/supabase';
import { NotAvailable, useBook } from './BookHome';

interface BookData {
  book: BookInput;
  themeId: string;
  themeVersion: number;
  unapprovedChapters: string[];
}

const CHOICES: { value: PhotoDecision; label: string }[] = [
  { value: 'smaller', label: 'Print it smaller' },
  { value: 'replace', label: 'We will upload a better copy' },
  { value: 'accept', label: 'Print it anyway' },
  { value: 'exclude', label: 'Leave it out' },
];

/** Screen proof of the whole book (phone friendly), low-resolution photo choices, and print files for staff. */
export function Proof() {
  const { pid = '' } = useParams();
  const book = useBook(pid);
  const profile = useProfile();
  const qc = useQueryClient();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string>();
  const [pollUntil, setPollUntil] = useState(0);
  const data = useQuery({
    queryKey: ['proof', pid],
    queryFn: () => apiFetch<BookData>(`/v1/projects/${pid}/book`),
    retry: false,
    staleTime: 4 * 60_000,
  });
  const renders = useQuery({
    queryKey: ['renders', pid],
    refetchInterval: Date.now() < pollUntil ? 3000 : false,
    queryFn: async () =>
      (
        await supabase
          .from('jobs')
          .select('id, status, error, output, created_at')
          .eq('project_id', pid)
          .eq('operation', 'render.print')
          .order('created_at', { ascending: false })
          .limit(1)
      ).data?.[0] as
        | {
            status: string;
            error: string | null;
            output: {
              pages: number;
              interior: { assetId: string };
              cover: { assetId: string };
            } | null;
          }
        | undefined,
  });
  const laid = useMemo(() => {
    if (!data.data) return null;
    const theme = getTheme(data.data.themeId, data.data.themeVersion);
    const out = layoutBook(data.data.book, theme, DEFAULT_PRINT_SPEC);
    return { ...out, html: renderBookHtml(out.pages, theme, DEFAULT_PRINT_SPEC, 'screen') };
  }, [data.data]);

  if (book.isPending || data.isPending) return <p role="status">Loading…</p>;
  if (!book.data) return <NotAvailable />;
  if (data.isError) return <p role="alert">{data.error.message}</p>;
  const role = book.data.role;
  const planner = role === 'organiser' || role === 'editor' || !!profile.data?.is_staff;
  const staff = role === 'editor' || !!profile.data?.is_staff;
  const photos = new Map(
    data.data.book.chapters.flatMap((c) => c.photos).map((p) => [p.assetId, p]),
  );

  async function decide(assetId: string, decision: PhotoDecision) {
    setMsg(undefined);
    try {
      await apiFetch(`/v1/projects/${pid}/photos/${assetId}/decision`, {
        body: { decision, note: notes[assetId] ?? '' },
      });
      await qc.invalidateQueries({ queryKey: ['proof', pid] });
    } catch (e) {
      setMsg(
        e instanceof Error
          ? e.message
          : 'We could not save your choice about that photo. Please try again.',
      );
    }
  }
  async function download(assetId: string) {
    const r = await apiFetch<{ original: string }>(`/v1/projects/${pid}/assets/${assetId}/url`);
    window.open(r.original, '_blank', 'noopener');
  }

  const last = renders.data;
  return (
    <section aria-labelledby="proof-title">
      <p>
        <Link to={`/books/${pid}`}>← {book.data.title}</Link>
      </p>
      <h1 id="proof-title">Proof</h1>
      <p className="muted" data-testid="proof-summary">
        {laid?.pages.length} pages, {DEFAULT_PRINT_SPEC.trimWidthIn} ×{' '}
        {DEFAULT_PRINT_SPEC.trimHeightIn} in
        {data.data.unapprovedChapters.length > 0 &&
          `. Not yet approved: ${data.data.unapprovedChapters.join(', ')}`}
      </p>

      {laid && laid.photoIssues.length > 0 && (
        <div className="card" role="region" aria-label="Photos that may print blurry">
          <h2>Photos that may print blurry</h2>
          {laid.photoIssues.map((i) => (
            <div key={i.assetId} className="media">
              <img className="thumb" src={photos.get(i.assetId)?.src} alt="Low resolution photo" />
              <p>
                Chapter {i.chapter}: {i.ppi} dots per inch at this size; {i.minPpi} is the minimum
                for a sharp print.
                {i.decision &&
                  ` Current choice: ${CHOICES.find((c) => c.value === i.decision)?.label}.`}
              </p>
              {planner && (
                <>
                  <input
                    aria-label="Note (needed to print anyway)"
                    placeholder="Note, e.g. the only photo of that night"
                    value={notes[i.assetId] ?? ''}
                    onChange={(e) => setNotes({ ...notes, [i.assetId]: e.target.value })}
                  />
                  <div className="row wrap">
                    {CHOICES.map((c) => (
                      <button
                        key={c.value}
                        type="button"
                        onClick={() => decide(i.assetId, c.value)}
                      >
                        {c.label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      )}
      {msg && (
        <p className="error" role="alert">
          {msg}
        </p>
      )}

      {staff && (
        <div className="card">
          <h2>Print files</h2>
          <button
            type="button"
            onClick={() =>
              apiFetch(`/v1/projects/${pid}/render/print`, { body: {} }).then(
                () => {
                  setPollUntil(Date.now() + 120_000);
                  return renders.refetch();
                },
                (e: unknown) => setMsg(e instanceof Error ? e.message : 'Could not start.'),
              )
            }
          >
            Make print files
          </button>
          {last && (
            <p role="status" data-testid="render-status">
              {last.status === 'succeeded' && last.output ? (
                <>
                  Ready: {last.output.pages} interior pages.{' '}
                  <button
                    type="button"
                    className="link"
                    onClick={() => download(last.output!.interior.assetId)}
                  >
                    Interior PDF
                  </button>{' '}
                  <button
                    type="button"
                    className="link"
                    onClick={() => download(last.output!.cover.assetId)}
                  >
                    Cover PDF
                  </button>
                </>
              ) : last.status === 'failed' ? (
                `Could not make the files: ${last.error}`
              ) : (
                'Making the files…'
              )}
            </p>
          )}
          <p className="hint">
            Intermediate files: check them against the printer’s spec sheet before ordering.
          </p>
        </div>
      )}

      {laid && (
        <iframe
          className="proof-frame"
          title="Book proof"
          srcDoc={laid.html}
          sandbox="allow-same-origin"
        />
      )}
    </section>
  );
}
