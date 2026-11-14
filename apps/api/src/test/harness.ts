import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import postgres from 'postgres';
import { MockPaymentProvider, ConsoleMailer, apiEnvSchema, parseEnv } from '@storybook/shared';
import { s3StoreFromEnv } from '@storybook/shared/s3';
import { createApp } from '../app';
import { supabaseTokenVerifier } from '../lib/verify-token';

/** Real local Supabase: real users, real JWTs, real database. Needs `supabase start` and `pnpm env:local`. */
export function createHarness() {
  const url = process.env.SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  const publishable = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !secret || !publishable || !process.env.DATABASE_URL) {
    throw new Error('Database tests need .env: run `supabase start` then `pnpm env:local`.');
  }
  const sql = postgres(process.env.DATABASE_URL, { max: 5 });
  const mailer = new ConsoleMailer(() => {});
  /** Every line the API logged, for checks that secrets never reach logs. */
  const logs: string[] = [];
  const store = s3StoreFromEnv(parseEnv(apiEnvSchema, process.env));
  const app = createApp({
    sql,
    verifyToken: supabaseTokenVerifier(url),
    mailer,
    store,
    appBaseUrl: 'http://127.0.0.1:5173',
    inviteTtlDays: 14,
    textModelId: 'mock/default',
    payments: new MockPaymentProvider(),
    pricing: { pricePerCopyMinor: 399900, currency: 'INR' },
    log: (line: string) => logs.push(line),
  });
  const admin = createClient(url, secret, { auth: { persistSession: false } });

  async function user(opts: { adult?: boolean; staff?: boolean } = {}) {
    const email = `t-${randomUUID().slice(0, 8)}@storybook.test`;
    const password = `pw-${randomUUID()}`;
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (error || !data.user) throw error ?? new Error('createUser failed');
    if (opts.adult !== false)
      await sql`update public.profiles set adult_attested_at = now(), display_name = ${email} where id = ${data.user.id}`;
    if (opts.staff)
      await sql`update public.profiles set is_staff = true where id = ${data.user.id}`;
    const client = createClient(url!, publishable!, { auth: { persistSession: false } });
    const signIn = await client.auth.signInWithPassword({ email, password });
    if (signIn.error || !signIn.data.session) throw signIn.error ?? new Error('sign in failed');
    const token = signIn.data.session.access_token;
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await app.request(path, {
        method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const json = (await res.json().catch(() => null)) as Record<string, any> | null; // eslint-disable-line @typescript-eslint/no-explicit-any -- test convenience
      return { status: res.status, body: json };
    };
    return { id: data.user.id, email, token, client, call };
  }

  return { app, sql, mailer, store, user, logs, close: () => sql.end() };
}

export type TestUser = Awaited<ReturnType<ReturnType<typeof createHarness>['user']>>;

export const newBook = (title = 'Test book') => ({ title, termsAccepted: true as const });
export const tokenFrom = (link: string) => link.split('#')[1]!;
