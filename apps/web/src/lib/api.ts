import { env } from './env';
import { supabase } from './supabase';

export interface ApiErrorBody {
  error: { code: string; message: string };
}

/** Calls the API with the signed-in user's access token. */
export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const headers = new Headers(init.headers);
  if (data.session) headers.set('Authorization', `Bearer ${data.session.access_token}`);
  if (init.body) headers.set('Content-Type', 'application/json');
  const res = await fetch(`${env.VITE_API_URL}${path}`, { ...init, headers });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      (body as ApiErrorBody | null)?.error?.message ?? 'Something went wrong. Please try again.';
    throw new Error(message);
  }
  return body as T;
}
