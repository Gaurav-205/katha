import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { APP_NAME } from '@storybook/shared';
import { useSession } from '../lib/session';
import { supabase } from '../lib/supabase';
import { statusLabel } from '../lib/labels';

export function Home() {
  const { session, loading } = useSession();
  if (loading) return <p role="status">Loading…</p>;
  if (!session) {
    return (
      <section aria-labelledby="home-title" className="hero">
        <p className="eyebrow">A book your friends write together</p>
        <h1 id="home-title">{APP_NAME}</h1>
        <p className="lede">Turn your group's photos, voices and memories into one printed book.</p>
        <Link className="button primary" to="/sign-in">
          Sign in
        </Link>
        <ol className="steps" aria-label="How it works">
          <li>Everyone adds photos, voice notes and written memories from their phone.</li>
          <li>You check the facts together and approve each chapter.</li>
          <li>We print the book, with a button for each chapter that plays your voices.</li>
        </ol>
      </section>
    );
  }
  return <MyBooks userId={session.user.id} />;
}

function MyBooks({ userId }: { userId: string }) {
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
      <Link className="button primary" to="/books/new">
        Create a book
      </Link>
      {books.isPending && <p role="status">Loading your books…</p>}
      {books.isError && <p role="alert">We could not load your books. Please reload.</p>}
      {books.data?.length === 0 && (
        <p>You are not in any books yet. Create one, or open an invitation link.</p>
      )}
      <ul className="cards">
        {books.data?.map((b) => (
          <li key={b.projects.id}>
            <Link to={`/books/${b.projects.id}`}>{b.projects.title}</Link>
            <span className="muted">
              {b.role} · {statusLabel(b.projects.status)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
