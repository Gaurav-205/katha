import { useQueryClient } from '@tanstack/react-query';
import { Link, Outlet, useNavigate } from 'react-router';
import { APP_NAME } from '@storybook/shared';
import { useSession } from './lib/session';
import { supabase } from './lib/supabase';

export function Layout() {
  const { session } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();

  async function signOut() {
    await supabase.auth.signOut();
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
        </Link>
        <nav aria-label="Main">
          {session ? (
            <button type="button" className="link" onClick={signOut}>
              Sign out
            </button>
          ) : (
            <Link to="/sign-in">Sign in</Link>
          )}
        </nav>
      </header>
      <main id="main">
        <Outlet />
      </main>
    </>
  );
}
