import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import type { OutlineEpisode } from '@storybook/shared';
import { AssetView } from '../components/Media';
import { apiFetch, ApiRequestError } from '../lib/api';
import { useProfile } from '../lib/session';
import { supabase } from '../lib/supabase';
import { NotAvailable, useBook } from './BookHome';

interface Loaded {
  outline: { id: string; version: number; status: string } | null;
  episodes: (OutlineEpisode & { id?: string })[];
  facts: Map<string, string>;
  names: Map<string, string>;
}

function useOutline(pid: string, poll: boolean) {
  return useQuery({
    queryKey: ['outline', pid],
    refetchInterval: poll ? 3000 : false,
    queryFn: async (): Promise<Loaded> => {
      const [{ data: o }, claims, people] = await Promise.all([
        supabase
          .from('outlines')
          .select('id, version, status')
          .eq('project_id', pid)
          .order('version', { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from('claims')
          .select('id, statement')
          .eq('project_id', pid)
          .eq('status', 'approved')
          .order('date_start', { nullsFirst: false }),
        supabase.from('people').select('id, display_name').eq('project_id', pid),
      ]);
      const facts = new Map(
        (claims.data ?? []).map((c) => [c.id as string, c.statement as string]),
      );
      const names = new Map(
        (people.data ?? []).map((p) => [p.id as string, p.display_name as string]),
      );
      if (!o) return { outline: null, episodes: [], facts, names };
      const { data: eps } = await supabase
        .from('episodes')
        .select('id, position, title, summary, episode_items(item_type, item_id, position)')
        .eq('outline_id', o.id)
        .order('position');
      const episodes = (eps ?? []).map((e) => {
        const items = (
          e.episode_items as { item_type: string; item_id: string; position: number }[]
        ).sort((a, b) => a.position - b.position);
        const of = (t: string) => items.filter((i) => i.item_type === t).map((i) => i.item_id);
        return {
          id: e.id as string,
          title: e.title as string,
          summary: e.summary as string,
          claimIds: of('claim'),
          peopleIds: of('person'),
          photoAssetIds: of('photo'),
          audioSegmentIds: of('audio_segment'),
        };
      });
      return { outline: o as Loaded['outline'], episodes, facts, names };
    },
  });
}

/** Outline: six chapter cards the organiser can understand without help; planners edit, the organiser approves. */
export function Outline() {
  const { pid = '' } = useParams();
  const book = useBook(pid);
  const profile = useProfile();
  const [pollUntil, setPollUntil] = useState(0);
  const data = useOutline(pid, Date.now() < pollUntil);
  const qc = useQueryClient();
  const [draft, setDraft] = useState<OutlineEpisode[] | null>(null);
  const [message, setMessage] = useState<string>();
  if (book.isPending || data.isPending) return <p role="status">Loading…</p>;
  if (!book.data) return <NotAvailable />;
  if (data.isError) return <p role="alert">We could not load the outline. Please reload.</p>;

  const { outline, episodes, facts, names } = data.data;
  const role = book.data.role;
  const planner = role === 'organiser' || role === 'editor' || !!profile.data?.is_staff;
  const view = draft ?? episodes;
  const used = new Set(view.flatMap((e) => e.claimIds));
  const unused = [...facts.keys()].filter((id) => !used.has(id));
  const refresh = () => qc.invalidateQueries({ queryKey: ['outline', pid] });
  const edit = (i: number, patch: Partial<OutlineEpisode>) =>
    setDraft(view.map((e, j) => (j === i ? { ...e, ...patch } : e)));
  const moveFact = (id: string, to: number) =>
    setDraft(
      view.map((e, j) => ({
        ...e,
        claimIds:
          j === to
            ? [...e.claimIds.filter((c) => c !== id), id]
            : e.claimIds.filter((c) => c !== id),
      })),
    );
  const swap = (i: number, j: number) => {
    const next = [...view];
    [next[i], next[j]] = [next[j]!, next[i]!];
    setDraft(next);
  };

  async function run(fn: () => Promise<unknown>, done: string) {
    setMessage(undefined);
    try {
      await fn();
      setMessage(done);
      await refresh();
    } catch (e) {
      setMessage(
        e instanceof ApiRequestError
          ? e.message
          : 'We could not save the outline. Please try again.',
      );
    }
  }

  return (
    <section aria-labelledby="ol-title">
      <p>
        <Link to={`/books/${pid}`}>← {book.data.title}</Link>
      </p>
      <h1 id="ol-title">Outline</h1>
      {outline ? (
        <p className="muted" data-testid="outline-status">
          Version {outline.version},{' '}
          {outline.status === 'approved' ? 'approved' : 'needs the organiser’s approval'}
        </p>
      ) : (
        <p>No outline yet. It is made from the approved facts on the timeline.</p>
      )}
      {planner && !draft && (
        <div className="row wrap">
          <button
            type="button"
            onClick={() =>
              run(async () => {
                await apiFetch(`/v1/projects/${pid}/outline/propose`, { body: {} });
                setPollUntil(Date.now() + 60_000);
              }, 'Suggesting an outline…')
            }
          >
            Suggest an outline
          </button>
          {outline && (
            <button type="button" onClick={() => setDraft(episodes)}>
              Edit
            </button>
          )}
          {outline?.status === 'draft' && role === 'organiser' && (
            <button
              type="button"
              className="primary"
              onClick={() =>
                run(
                  () =>
                    apiFetch(`/v1/projects/${pid}/outlines/${outline.id}/approve`, {
                      body: { version: outline.version },
                    }),
                  'Outline approved.',
                )
              }
            >
              Approve this outline
            </button>
          )}
        </div>
      )}
      {draft && (
        <div className="row wrap">
          <button
            type="button"
            className="primary"
            onClick={() =>
              run(async () => {
                await apiFetch(`/v1/projects/${pid}/outline`, {
                  method: 'PUT',
                  body: { baseVersion: outline?.version ?? 0, episodes: draft },
                });
                setDraft(null);
              }, 'Saved as a new version. It needs approval again.')
            }
          >
            Save as a new version
          </button>
          <button type="button" onClick={() => setDraft(null)}>
            Cancel
          </button>
        </div>
      )}
      {message && <p role="status">{message}</p>}

      <ol className="episodes">
        {view.map((e, i) => (
          <li key={i} className="card episode">
            <span className="muted">Chapter {i + 1}</span>
            {draft ? (
              <>
                <input
                  aria-label={`Title of chapter ${i + 1}`}
                  value={e.title}
                  onChange={(ev) => edit(i, { title: ev.target.value })}
                />
                <input
                  aria-label={`Summary of chapter ${i + 1}`}
                  value={e.summary}
                  onChange={(ev) => edit(i, { summary: ev.target.value })}
                />
                <div className="row">
                  <button
                    type="button"
                    disabled={i === 0}
                    onClick={() => swap(i, i - 1)}
                    aria-label={`Move chapter ${i + 1} up`}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    disabled={i === view.length - 1}
                    onClick={() => swap(i, i + 1)}
                    aria-label={`Move chapter ${i + 1} down`}
                  >
                    ↓
                  </button>
                </div>
              </>
            ) : (
              <>
                <h2>{e.title}</h2>
                {e.summary && <p>{e.summary}</p>}
              </>
            )}
            {e.peopleIds.length > 0 && (
              <p className="muted">
                With {e.peopleIds.map((id) => names.get(id) ?? 'someone').join(', ')}
              </p>
            )}
            {e.photoAssetIds.length > 0 ? (
              <div className="thumbs">
                {e.photoAssetIds.slice(0, 3).map((id) => (
                  <AssetView key={id} pid={pid} assetId={id} kind="photo" />
                ))}
              </div>
            ) : (
              <p className="muted">No photo yet</p>
            )}
            {outline?.status === 'approved' && !draft && (e as { id?: string }).id && (
              <Link to={`/books/${pid}/chapters/${(e as { id?: string }).id}`}>Open chapter</Link>
            )}
            <details>
              <summary>
                {e.claimIds.length} fact{e.claimIds.length === 1 ? '' : 's'}
              </summary>
              <ul>
                {e.claimIds.map((id) => (
                  <li key={id}>
                    {facts.get(id) ?? 'A fact that is no longer approved'}
                    {draft && (
                      <MoveTo count={view.length} current={i} onMove={(to) => moveFact(id, to)} />
                    )}
                  </li>
                ))}
              </ul>
            </details>
          </li>
        ))}
      </ol>
      {draft && unused.length > 0 && (
        <div className="card">
          <h2>Facts not in any chapter</h2>
          <ul>
            {unused.map((id) => (
              <li key={id}>
                {facts.get(id)}{' '}
                <MoveTo count={view.length} current={-1} onMove={(to) => moveFact(id, to)} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function MoveTo({
  count,
  current,
  onMove,
}: {
  count: number;
  current: number;
  onMove: (to: number) => void;
}) {
  return (
    <select aria-label="Move to chapter" value="" onChange={(e) => onMove(Number(e.target.value))}>
      <option value="">Move to…</option>
      {Array.from({ length: count }, (_, i) => i)
        .filter((i) => i !== current)
        .map((i) => (
          <option key={i} value={i}>
            Chapter {i + 1}
          </option>
        ))}
    </select>
  );
}
