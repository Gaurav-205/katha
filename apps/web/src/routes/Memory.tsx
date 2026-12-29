import { useEffect, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router';
import { CONTEXT_KEYS, DONT_REMEMBER } from '@storybook/shared';
import { AssetView } from '../components/Media';
import { apiFetch } from '../lib/api';
import { uuid } from '../lib/ids';
import { useSession } from '../lib/session';
import { supabase } from '../lib/supabase';
import { NotAvailable } from './BookHome';
import { MemoryEditor } from './MemoryEditor';
import { PROMPTS, type AssetRow, type ContributionRow } from './memory-types';

function useMemory(cid: string) {
  return useQuery({
    queryKey: ['memory', cid],
    queryFn: async () => {
      const [c, a] = await Promise.all([
        supabase
          .from('contributions')
          .select(
            'id, author_id, title, body_text, context, exclude_from_book, visibility, version, source_call_id',
          )
          .eq('id', cid)
          .maybeSingle(),
        supabase
          .from('assets')
          .select('id, kind, status, rejection_reason, byte_size')
          .eq('contribution_id', cid)
          .is('derived_from', null)
          .neq('status', 'deleted')
          .order('created_at'),
      ]);
      if (c.error ?? a.error) throw c.error ?? a.error;
      return {
        contribution: c.data as ContributionRow | null,
        assets: (a.data ?? []) as AssetRow[],
      };
    },
    refetchOnWindowFocus: false,
  });
}

/** /books/:pid/memories/new — creates a draft with a client-chosen id (safe to retry), then opens it. */
export function NewMemory() {
  const { pid = '' } = useParams();
  const navigate = useNavigate();
  const [id] = useState(uuid);
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    apiFetch(`/v1/projects/${pid}/contributions`, { body: { id } })
      .then(() => navigate(`/books/${pid}/memories/${id}`, { replace: true }))
      .catch((e: unknown) =>
        setError(
          e instanceof Error ? e.message : 'We could not start a new memory. Please try again.',
        ),
      );
  }, [pid, id, navigate, attempt]);

  if (!error) return <p role="status">Starting a new memory…</p>;
  return (
    <div role="alert" className="card">
      <p>{error}</p>
      <Button
        label="Try again"
        onClick={() => {
          setError(undefined);
          setAttempt((a) => a + 1);
        }}
      />
    </div>
  );
}

/** Screen 3: Add a memory. Authors edit; the organiser and editors see submitted memories read-only. */
export function Memory() {
  const { pid = '', cid = '' } = useParams();
  const { session } = useSession();
  const memory = useMemory(cid);
  if (memory.isPending) return <p role="status">Loading…</p>;
  if (memory.isError) return <p role="alert">We could not load this memory. Please reload.</p>;
  const c = memory.data.contribution;
  if (!c) return <NotAvailable />;
  if (c.author_id !== session?.user.id)
    return <ReadOnlyMemory pid={pid} c={c} assets={memory.data.assets} />;
  return <MemoryEditor key={c.id} pid={pid} c={c} assets={memory.data.assets} />;
}

function ReadOnlyMemory({
  pid,
  c,
  assets,
}: {
  pid: string;
  c: ContributionRow;
  assets: AssetRow[];
}) {
  const ready = assets.filter((a) => a.status === 'ingested');
  return (
    <section aria-labelledby="ro-title">
      <p>
        <Link to={`/books/${pid}`}>← Back to the book</Link>
      </p>
      <h1 id="ro-title">{c.title || 'A memory'}</h1>
      {c.exclude_from_book && <p className="badge">Keep out of the book</p>}
      <ul className="media-list">
        {ready.map((a) => (
          <li key={a.id} className="media">
            <AssetView pid={pid} assetId={a.id} kind={a.kind} />
          </li>
        ))}
      </ul>
      {c.body_text && <p className="prose">{c.body_text}</p>}
      <dl>
        {CONTEXT_KEYS.filter((k) => c.context?.[k]).map((k) => (
          <div key={k}>
            <dt>{PROMPTS[k]}</dt>
            <dd>{c.context[k] === DONT_REMEMBER ? "Doesn't remember" : c.context[k]}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
