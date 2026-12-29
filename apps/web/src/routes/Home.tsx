import { lazy, Suspense } from 'react';
import { useSession } from '../lib/session';
import { sessionStore } from '../lib/session-store';

const landing = () => import('./Landing').then((m) => ({ default: m.Landing }));
const Landing = lazy(landing);
const MyBooks = lazy(() => import('./MyBooks').then((m) => ({ default: m.MyBooks })));

// A visitor is about to see the landing page: fetch it while React starts, not after.
if (location.pathname === '/' && !sessionStore.get().loading) void landing();

export function Home() {
  const { session, loading } = useSession();
  if (loading) return <p role="status">Loading…</p>;
  return (
    <Suspense fallback={<p role="status">Loading…</p>}>
      {session ? <MyBooks userId={session.user.id} /> : <Landing />}
    </Suspense>
  );
}
