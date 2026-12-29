import { useQuery } from '@tanstack/react-query';
import { Button } from '@astryxdesign/core/Button';
import { Link } from 'react-router';
import { supabase } from '../lib/supabase';
import { statusLabel } from '../lib/labels';

export function MyBooks({ userId }: { userId: string }) {
  const books = useQuery({
    queryKey: ['my-books', userId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('project_members')
        .select('role, projects(id, title, status)')
        .eq('user_id', userId)
        .is('revoked_at', null);
      if (error) throw error;
      return data as unknown as {
        role: string;
        projects: { id: string; title: string; status: string };
      }[];
    },
  });

  return (
    <section aria-labelledby="books-title">
      <h1 id="books-title">Your books</h1>
      <div className="row wrap">
        <Button label="Create a book" variant="primary" href="/books/new" />
        <Button label="Request a book with a call" variant="secondary" href="/request" />
      </div>
      {books.isPending && <p role="status">Loading your books…</p>}
      {books.isError && <p role="alert">We could not load your books. Please reload.</p>}
      {books.data?.length === 0 && (
        <p>You are not in any books yet. Create one, or open an invitation link.</p>
      )}
      <ul className="cards">
        {books.data?.map((b) => (
          <li key={b.projects.id}>
            <Link to={`/books/${b.projects.id}`}>{b.projects.title}</Link>
            <span className="muted">{statusLabel(b.projects.status)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
