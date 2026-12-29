import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../lib/api';
import { Link, useParams } from 'react-router';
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
        {statusLabel(b.status)} · memories due {formatDate(b.contribution_deadline)}
      </p>
      <DeletionNotice pid={b.id} deleteAfter={b.delete_after} organiser={b.role === 'organiser'} />
      {b.status === 'COLLECTING' ? (
        <Link className="button primary" to={`/books/${b.id}/memories/new`}>
          Add a memory
        </Link>
      ) : (
        <p>This book is not collecting new memories right now.</p>
      )}
      {b.role === 'organiser' && b.status === 'COLLECTING' && (
        <CloseCollection pid={b.id} version={b.version} />
      )}
      <nav aria-label="This book">
        <ul className="book-nav">
          <li>
            <Link to={`/books/${b.id}/timeline`}>Timeline and questions</Link>
          </li>
          <li>
            <Link to={`/books/${b.id}/outline`}>Outline</Link>
          </li>
          <li>
            <Link to={`/books/${b.id}/proof`}>Proof</Link>
          </li>
          <li>
            <Link to={`/books/${b.id}/edition`}>Edition</Link>
          </li>
          <li>
            <Link to={`/books/${b.id}/order`}>Order</Link>
          </li>
        </ul>
      </nav>
      <Memories pid={b.id} manages={manages} />
      {manages && (
        <p>
          <Link to={`/books/${b.id}/people`}>People and invitations</Link>
        </p>
      )}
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
        .select('id, title, body_text, visibility, author_id, updated_at, profiles(display_name)')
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
      {mine.length === 0 && <p>Start with one photo and one memory. You can add more later.</p>}
      <ul className="cards">
        {mine.map((m) => (
          <li key={m.id}>
            <Link to={`/books/${pid}/memories/${m.id}`}>{label(m)}</Link>
            <span className="badge">{m.visibility === 'submitted' ? 'submitted' : 'draft'}</span>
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
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  }
  return (
    <p>
      <button type="button" className="link" onClick={close}>
        Stop collecting and check the facts
      </button>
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
