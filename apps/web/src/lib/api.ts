import { env } from './env';
import { supabase } from './supabase';

export interface FieldIssue {
  path: (string | number)[];
  message: string;
}

/** Error from the API, with a stable code and plain message for the user. */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }

  /** Field -> message map for inline form errors (400 validation_failed). */
  fieldErrors(): Record<string, string> {
    if (this.code !== 'validation_failed' || !Array.isArray(this.details)) return {};
    return Object.fromEntries(
      (this.details as FieldIssue[]).map((i) => [String(i.path[0]), i.message]),
    );
  }
}

/** Calls the API with the signed-in user's access token. All writes go through here (rule 3). */
export async function apiFetch<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const headers = new Headers();
  if (data.session) headers.set('Authorization', `Bearer ${data.session.access_token}`);
  if (init.body !== undefined) headers.set('Content-Type', 'application/json');
  let res: Response;
  try {
    res = await fetch(`${env.VITE_API_URL}${path}`, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new ApiRequestError(
      0,
      'network',
      'We could not reach the server. Check your connection and try again.',
    );
  }
  const body = (await res.json().catch(() => null)) as {
    error?: { code: string; message: string; details?: unknown };
  } | null;
  if (!res.ok) {
    const e = body?.error;
    throw new ApiRequestError(
      res.status,
      e?.code ?? 'unknown',
      e?.message ?? 'Our server could not finish that. Please try again in a minute.',
      e?.details,
    );
  }
  return body as T;
}

/** Turns zod issues into the same field map the API returns. */
export function issuesToFields(
  issues: { path: PropertyKey[]; message: string }[],
): Record<string, string> {
  return Object.fromEntries(issues.map((i) => [String(i.path[0]), i.message]));
}
