import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@astryxdesign/core/Button';
import { Suspense } from 'react';
import { Link, Outlet, useNavigate } from 'react-router';
import { APP_NAME } from '@storybook/shared';
import { signOut, useProfile, useSession } from './lib/session';

export function Layout() {
  const { session } = useSession();
  const profile = useProfile();
  const qc = useQueryClient();
  const navigate = useNavigate();

  async function leave() {
    await signOut();
    qc.clear();
    navigate('/');
  }

  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="bar">
        <Link to="/" className="brand">
          {APP_NAME}
          <span lang="hi" aria-hidden="true">
            कथा
          </span>
        </Link>
        <nav aria-label="Main">
          {profile.data?.is_staff && <Link to="/production">Production</Link>}
          {session ? (
            <Button label="Sign out" variant="ghost" onClick={leave} />
          ) : (
            <>
              <Link to="/sample">Sample</Link>
              <Link to="/sign-in">Sign in</Link>
            </>
          )}
        </nav>
      </header>
      <main id="main">
        <Suspense fallback={<p role="status">Loading…</p>}>
          <Outlet />
        </Suspense>
      </main>
    </>
  );
}
