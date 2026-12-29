import { createClient } from '@supabase/supabase-js';
import { env } from './env';
import { sessionStore } from './session-store';

/** Browser client: publishable key only. Reads go through RLS; writes go through the API. */
export const supabase = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY);

// Fires once with the saved session (or none), then on every sign-in, refresh and sign-out.
supabase.auth.onAuthStateChange((_event, session) => sessionStore.set(session));
