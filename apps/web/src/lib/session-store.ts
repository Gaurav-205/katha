import type { Session } from '@supabase/supabase-js';

/**
 * Who is signed in, kept apart from the Supabase client so that a visitor's first page does not download it.
 * lib/supabase.ts reports every change here.
 */
export interface SessionState {
  session: Session | null;
  loading: boolean;
}

/** A saved sign-in, or a sign-in link being opened. Only then is there something to wait for. */
function mayBeSignedIn() {
  if (/access_token|error_description|[?&]code=/.test(location.hash + location.search)) return true;
  try {
    return Object.keys(localStorage).some((k) => /^sb-.*-auth-token/.test(k));
  } catch {
    return false;
  }
}

let state: SessionState = { session: null, loading: mayBeSignedIn() };
const listeners = new Set<() => void>();

export const sessionStore = {
  get: () => state,
  set(session: Session | null) {
    state = { session, loading: false };
    listeners.forEach((tell) => tell());
  },
  subscribe(tell: () => void) {
    listeners.add(tell);
    return () => void listeners.delete(tell);
  },
};
