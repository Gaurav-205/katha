import type { ReactNode } from 'react';
import { useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Navigate, useLocation } from 'react-router';
import { sessionStore } from './session-store';

const loadSupabase = () => import('./supabase').then((m) => m.supabase);
if (sessionStore.get().loading) void loadSupabase();

export const useSession = () => useSyncExternalStore(sessionStore.subscribe, sessionStore.get);

export async function signOut() {
  await (await loadSupabase()).auth.signOut();
}

export interface Profile {
  id: string;
  display_name: string;
  adult_attested_at: string | null;
  /** Staff rights in this session: a team account that has confirmed its authenticator code. */
  is_staff: boolean;
  /** Team account that still has to confirm its code at /verify. */
  needs_code: boolean;
}

/** Reads the assurance level from our own access token. Display only: the API and database check it themselves. */
function hasSecondFactor(accessToken: string | undefined) {
  try {
    const part = accessToken!.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/');
    return (JSON.parse(atob(part)) as { aal?: string }).aal === 'aal2';
  } catch {
    return false;
  }
}

export function useProfile() {
  const { session } = useSession();
  const uid = session?.user.id;
  const confirmed = hasSecondFactor(session?.access_token);
  return useQuery({
    queryKey: ['profile', uid, confirmed],
    enabled: !!uid,
    queryFn: async () => {
      const supabase = await loadSupabase();
      const { data, error } = await supabase
        .from('profiles')
        .select('id, display_name, adult_attested_at, is_staff')
        .eq('id', uid!)
        .single();
      if (error) throw error;
      return {
        ...data,
        is_staff: data.is_staff && confirmed,
        needs_code: data.is_staff && !confirmed,
      } as Profile;
    },
  });
}

/** Signed in and confirmed 18+ (D-10), or redirect to the right step. */
export function RequireMember({ children }: { children: ReactNode }) {
  const { session, loading } = useSession();
  const profile = useProfile();
  const loc = useLocation();
  const next = encodeURIComponent(loc.pathname + loc.search);
  if (loading || (session && profile.isPending)) return <p role="status">Loading…</p>;
  if (!session) return <Navigate to={`/sign-in?next=${next}`} replace />;
  if (profile.isError)
    return <p role="alert">We could not load your profile. Please reload the page.</p>;
  if (!profile.data?.adult_attested_at) return <Navigate to={`/welcome?next=${next}`} replace />;
  if (profile.data.needs_code) return <Navigate to={`/verify?next=${next}`} replace />;
  return <>{children}</>;
}

/** Only allow same-site relative paths as redirect targets. */
export const safeNext = (next: string | null) =>
  next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
