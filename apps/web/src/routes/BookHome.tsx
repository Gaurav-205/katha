import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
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
          .select('id, title, status, version, contribution_deadline')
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
  return (
    <section aria-labelledby="book-title">
      <h1 id="book-title">{b.title}</h1>
      <p className="muted">
        {statusLabel(b.status)} · memories due {formatDate(b.contribution_deadline)}
      </p>
      {b.role === 'organiser' || b.role === 'editor' ? (
        <Link className="button primary" to={`/books/${b.id}/people`}>
          People and invitations
        </Link>
      ) : (
        <p>You are in. Adding photos, voice notes and memories opens in the next update.</p>
      )}
    </section>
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
