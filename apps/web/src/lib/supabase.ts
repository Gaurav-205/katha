import { createClient } from '@supabase/supabase-js';
import { env } from './env';

/** Browser client: publishable key only. Reads go through RLS; writes go through the API. */
export const supabase = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY);
