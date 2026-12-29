import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { apiFetch } from '../lib/api';
import { useProfile } from '../lib/session';
import { supabase } from '../lib/supabase';
import { NotAvailable, useBook } from './BookHome';

interface EditionRow {
  id: string;
  version: number;
  status: string;
  approved_at: string | null;
  invalidated_reason: string | null;
  export_asset_id: string | null;
  snapshot: {
    tracks: { button: number; assetId: string; speaker: string; durationMs: number }[];
    chapters: { button: number; title: string }[];
  };
}

const STATUS: Record<string, string> = {
  candidate: 'Waiting for approval',
  approved: 'Approved',
  invalidated: 'Out of date',
  superseded: 'Replaced',
};

function Track({ pid, assetId, label }: { pid: string; assetId: string; label: string }) {
  const url = useQuery({
    queryKey: ['asset-url', assetId],
    queryFn: () => apiFetch<{ original: string }>(`/v1/projects/${pid}/assets/${assetId}/url`),
    staleTime: 4 * 60_000,
  });
  return url.data ? (
    <audio controls preload="none" src={url.data.original} aria-label={label} />
  ) : null;
}

/** Screen 7: approve the edition. The button stays disabled, with reasons, while anything blocks. */
export function Edition() {
  const { pid = '' } = useParams();
  const book = useBook(pid);
  const profile = useProfile();
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string>();
  const editions = useQuery({
    queryKey: ['editions', pid],
    queryFn: async () =>
      ((
        await supabase
          .from('editions')
          .select('id, version, status, approved_at, invalidated_reason, export_asset_id, snapshot')
          .eq('project_id', pid)
          .order('version', { ascending: false })
          .limit(1)
      ).data ?? []) as EditionRow[],
    refetchInterval: (q) =>
      q.state.data?.[0]?.status === 'approved' && !q.state.data[0].export_asset_id ? 3000 : false,
  });
  const latest = editions.data?.[0];
  const blockers = useQuery({
    queryKey: ['blockers', latest?.id],
    enabled: !!latest,
    queryFn: () =>
      apiFetch<{ status: string; blockers: { kind: string; message: string }[] }>(
        `/v1/projects/${pid}/editions/${latest!.id}/blockers`,
      ),
  });
  if (book.isPending || editions.isPending) return <p role="status">Loading…</p>;
  if (!book.data) return <NotAvailable />;
  const role = book.data.role;
  const staff = !!profile.data?.is_staff;
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['editions', pid] }),
      qc.invalidateQueries({ queryKey: ['blockers'] }),
    ]);
  const call = (fn: () => Promise<unknown>, done: string) =>
    fn().then(
      () => {
        setMsg(done);
        return refresh();
      },
      (e: unknown) =>
        setMsg(
          e instanceof Error ? e.message : 'We could not update the edition. Please try again.',
        ),
    );
  const list = blockers.data?.blockers ?? [];
  const canApprove =
    role === 'organiser' &&
    latest?.status === 'candidate' &&
    blockers.isSuccess &&
    list.length === 0;

  return (
    <section aria-labelledby="ed-title">
      <p>
        <Link to={`/books/${pid}`}>← {book.data.title}</Link>
      </p>
      <h1 id="ed-title">Approve the edition</h1>
      <p>
        Check the whole book in the <Link to={`/books/${pid}/proof`}>proof</Link> and listen to
        every track. Approving freezes exactly this version for printing.
      </p>
      {(role === 'organiser' || role === 'editor' || staff) && (
        <button
          type="button"
          onClick={() =>
            call(
              () => apiFetch(`/v1/projects/${pid}/editions`, { body: {} }),
              'A new candidate edition was made from the current book.',
            )
          }
        >
          {latest ? 'Make a new candidate from the current book' : 'Make a candidate edition'}
        </button>
      )}
      {msg && <p role="status">{msg}</p>}
      {latest && (
        <div className="card">
          <h2>
            Edition {latest.version}:{' '}
            <span data-testid="edition-status">{STATUS[latest.status] ?? latest.status}</span>
          </h2>
          {latest.invalidated_reason && (
            <p className="error">Changed after approval: {latest.invalidated_reason}</p>
          )}
          {list.length > 0 && (
            <>
              <h3>Still to do</h3>
              <ul data-testid="blockers">
                {list.map((b, i) => (
                  <li key={i}>{b.message}</li>
                ))}
              </ul>
            </>
          )}
          {latest.status === 'candidate' && role === 'organiser' && (
            <button
              type="button"
              className="primary"
              disabled={!canApprove}
              onClick={() =>
                call(
                  () =>
                    apiFetch(`/v1/projects/${pid}/editions/${latest.id}/approve`, {
                      body: { version: latest.version },
                    }),
                  'Approved. This edition is frozen for printing.',
                )
              }
            >
              Approve this edition
            </button>
          )}
          {latest.snapshot.tracks.length > 0 && (
            <>
              <h3>Tracks</h3>
              <ol>
                {latest.snapshot.tracks.map((t) => (
                  <li key={t.button}>
                    Button {t.button}:{' '}
                    {latest.snapshot.chapters.find((c) => c.button === t.button)?.title},{' '}
                    {t.speaker}, {(t.durationMs / 1000).toFixed(0)} s
                    <Track pid={pid} assetId={t.assetId} label={`Track ${t.button}`} />
                  </li>
                ))}
              </ol>
            </>
          )}
          {staff && latest.status === 'approved' && (
            <div className="row wrap">
              <button
                type="button"
                onClick={() =>
                  call(
                    () =>
                      apiFetch(`/v1/projects/${pid}/editions/${latest.id}/export`, { body: {} }),
                    'Building the production package…',
                  )
                }
              >
                Export package
              </button>
              {latest.export_asset_id && (
                <button
                  type="button"
                  className="link"
                  onClick={() =>
                    apiFetch<{ original: string }>(
                      `/v1/projects/${pid}/assets/${latest.export_asset_id}/url`,
                    ).then((r) => window.open(r.original, '_blank', 'noopener'))
                  }
                >
                  Download package
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
