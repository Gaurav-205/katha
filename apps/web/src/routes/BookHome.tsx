import { useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../lib/api';
import { Link, useParams } from 'react-router';
import { CallCard } from '../components/CallCard';
import { DeleteBook, DeletionNotice } from '../components/DeleteBook';
import { formatDate, statusLabel } from '../lib/labels';
import { useSession } from '../lib/session';
import { supabase } from '../lib/supabase';

export function useBook(pid: string) {
  const { session } = useSession();
  return useQuery({
    queryKey: ['book', pid],
    queryFn: async () => {
      const [{ data: p, error }, { data: m }] = await Promise.all([
        supabase
          .from('projects')
          .select('id, title, status, version, contribution_deadline, delete_after')
          .eq('id', pid)
          .maybeSingle(),
        supabase
          .from('project_members')
          .select('role')
          .eq('project_id', pid)
          .eq('user_id', session!.user.id)
          .is('revoked_at', null)
          .maybeSingle(),
      ]);
      if (error) throw error;
      return p ? { ...p, role: (m?.role ?? null) as string | null } : null;
    },
  });
}

const STEPS = [
  {
    path: 'timeline',
    label: 'Timeline and questions',
    what: 'What people agree on, and what they do not.',
  },
  { path: 'outline', label: 'Outline', what: 'The six chapters, and what goes in each.' },
  { path: 'proof', label: 'Proof', what: 'Every page as it will print.' },
  { path: 'edition', label: 'Edition', what: 'The final yes. After this, nothing changes.' },
  { path: 'order', label: 'Order', what: 'Copies, address and delivery.' },
];

export function BookHome() {
  const { pid = '' } = useParams();
  const book = useBook(pid);
  if (book.isPending) return <p role="status">Loading…</p>;
  if (book.isError) return <p role="alert">We could not load this book. Please reload.</p>;
  if (!book.data) return <NotAvailable />;
  const b = book.data;
  const manages = b.role === 'organiser' || b.role === 'editor';
  return (
    <section aria-labelledby="book-title">
      <h1 id="book-title">{b.title}</h1>
      <p className="muted">
        {statusLabel(b.status)}. Memories are due by {formatDate(b.contribution_deadline)}.
      </p>
      <DeletionNotice pid={b.id} deleteAfter={b.delete_after} organiser={b.role === 'organiser'} />
      <CallCard pid={b.id} />
      {b.status === 'COLLECTING' ? (
        <Button label="Add a memory" variant="primary" href={`/books/${b.id}/memories/new`} />
      ) : (
        <p>This book is not collecting new memories right now.</p>
      )}
      {b.role === 'organiser' && b.status === 'COLLECTING' && (
        <CloseCollection pid={b.id} version={b.version} />
      )}
      <Memories pid={b.id} manages={manages} />
      <nav aria-labelledby="steps-title">
        <h2 id="steps-title">Making the book</h2>
        <ul className="book-nav">
          {manages && (
            <li>
              <Link to={`/books/${b.id}/people`}>People and invitations</Link>
              <p>Who is in, and who has not replied.</p>
            </li>
          )}
          {STEPS.map((s) => (
            <li key={s.path}>
              <Link to={`/books/${b.id}/${s.path}`}>{s.label}</Link>
              <p>{s.what}</p>
            </li>
          ))}
        </ul>
      </nav>
      <DeleteBook
        pid={b.id}
        title={b.title}
        deleteAfter={b.delete_after}
        organiser={b.role === 'organiser'}
      />
    </section>
  );
}

interface MemoryRow {
  id: string;
  title: string;
  body_text: string;
  visibility: string;
  author_id: string;
  updated_at: string;
  source_call_id: string | null;
  profiles: { display_name: string } | null;
}

/** Your own memories (drafts and submitted); organisers and editors also see everyone's submitted ones (RLS decides). */
function Memories({ pid, manages }: { pid: string; manages: boolean }) {
  const { session } = useSession();
  const me = session!.user.id;
  const list = useQuery({
    queryKey: ['my-memories', pid],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('contributions')
        .select(
          'id, title, body_text, visibility, author_id, updated_at, source_call_id, profiles(display_name)',
        )
        .eq('project_id', pid)
        .order('updated_at', { ascending: false });
      if (error) throw error;
      return data as unknown as MemoryRow[];
    },
  });
  if (!list.data) return null;
  const mine = list.data.filter((m) => m.author_id === me);
  const others = list.data.filter((m) => m.author_id !== me);
  const label = (m: MemoryRow) => m.title || m.body_text.slice(0, 60) || 'Untitled memory';
  return (
    <>
      <h2>Your memories</h2>
      {mine.some((m) => m.source_call_id && m.visibility !== 'submitted') && (
        <Banner
          status="info"
          title="Your words from the call are ready"
          description="Only you can see them. Open each draft, fix or remove anything, then submit."
        />
      )}
      {mine.length === 0 && <p>Start with one photo and one memory. You can add more later.</p>}
      <ul className="cards">
        {mine.map((m) => (
          <li key={m.id}>
            <Link to={`/books/${pid}/memories/${m.id}`}>{label(m)}</Link>
            <Badge label={m.visibility === 'submitted' ? 'submitted' : 'draft'} />
          </li>
        ))}
      </ul>
      {manages && (
        <>
          <h2>Submitted by others</h2>
          {others.length === 0 && <p className="muted">Nothing submitted yet.</p>}
          <ul className="cards">
            {others.map((m) => (
              <li key={m.id}>
                <Link to={`/books/${pid}/memories/${m.id}`}>{label(m)}</Link>
                <span className="muted">{m.profiles?.display_name || 'Someone'}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

/** Organiser ends collection so facts can be checked (COLLECTING -> FACT_REVIEW). */
function CloseCollection({ pid, version }: { pid: string; version: number }) {
  const qc = useQueryClient();
  const [error, setError] = useState<string>();
  async function close() {
    if (
      !confirm(
        'Stop collecting new memories and start checking the facts? Contributors can still fix their own memories.',
      )
    )
      return;
    try {
      await apiFetch(`/v1/projects/${pid}/transition`, { body: { to: 'FACT_REVIEW', version } });
      await qc.invalidateQueries({ queryKey: ['book', pid] });
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'We could not stop collecting memories. Please try again.',
      );
    }
  }
  return (
    <p>
      <Button label="Stop collecting and check the facts" variant="ghost" onClick={close} />
      {error && (
        <span className="error" role="alert">
          {' '}
          {error}
        </span>
      )}
    </p>
  );
}

export function NotAvailable() {
  return (
    <section>
      <h1>Book not available</h1>
      <p>This book does not exist, or you are no longer a member of it.</p>
      <Link to="/">Go to your books</Link>
    </section>
  );
}
