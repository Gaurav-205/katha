import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import postgres from 'postgres';
import { MockPaymentProvider, ConsoleMailer, apiEnvSchema, parseEnv } from '@storybook/shared';
import { s3StoreFromEnv } from '@storybook/shared/s3';
import { totpCode } from '@storybook/shared/totp';
import { createApp } from '../app';
import type { Deps } from '../deps';
import { supabaseTokenVerifier } from '../lib/verify-token';

/** Real local Supabase: real users, real JWTs, real database. Needs `supabase start` and `pnpm env:local`. */
export function createHarness() {
  const url = process.env.SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  const publishable = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  const { DATABASE_URL, API_DATABASE_URL, WORKER_DATABASE_URL } = process.env;
  if (
    !url ||
    !secret ||
    !publishable ||
    !DATABASE_URL ||
    !API_DATABASE_URL ||
    !WORKER_DATABASE_URL
  ) {
    throw new Error('Database tests need .env: run `supabase start` then `pnpm env:local`.');
  }
  /** Owner login, for test setup and checks. */
  const sql = postgres(DATABASE_URL, { max: 5 });
  /** The API and worker run with their real least-privilege logins, so a missing grant fails a test. */
  const apiSql = postgres(API_DATABASE_URL, { max: 5 });
  const workerSql = postgres(WORKER_DATABASE_URL, { max: 5 });
  const mailer = new ConsoleMailer(() => {});
  /** Every line the API logged, for checks that secrets never reach logs. */
  const logs: string[] = [];
  const store = s3StoreFromEnv(parseEnv(apiEnvSchema, process.env));
  const deps: Deps = {
    sql: apiSql,
    verifyToken: supabaseTokenVerifier(url),
    mailer,
    store,
    appBaseUrl: 'http://127.0.0.1:5173',
    inviteTtlDays: 14,
    textModelId: 'mock/default',
    payments: new MockPaymentProvider(),
    pricing: { pricePerCopyMinor: 399900, currency: 'INR' },
    log: (line: string) => logs.push(line),
  };
  const app = createApp(deps);
  const admin = createClient(url, secret, { auth: { persistSession: false } });

  /** `staff` accounts get a real authenticator and pass it, unless `mfa: false` leaves them at one factor. */
  async function user(opts: { adult?: boolean; staff?: boolean; mfa?: boolean } = {}) {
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
    const client = createClient(url!, publishable!, { auth: { persistSession: false } });
    const signIn = await client.auth.signInWithPassword({ email, password });
    if (signIn.error || !signIn.data.session) throw signIn.error ?? new Error('sign in failed');
    let token = signIn.data.session.access_token;
    if (opts.staff) {
      const enrolled = await client.auth.mfa.enroll({ factorType: 'totp' });
      if (enrolled.error) throw enrolled.error;
      const verified = await client.auth.mfa.challengeAndVerify({
        factorId: enrolled.data.id,
        code: totpCode(enrolled.data.totp.secret),
      });
      if (verified.error) throw verified.error;
      await sql`update public.profiles set is_staff = true where id = ${data.user.id}`;
      if (opts.mfa === false) {
        const again = await client.auth.signInWithPassword({ email, password });
        if (again.error) throw again.error;
        token = again.data.session.access_token;
      } else token = verified.data.access_token;
    }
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

  const close = () => Promise.all([sql.end(), apiSql.end(), workerSql.end()]);
  return { app, deps, sql, workerSql, mailer, store, user, logs, close };
}

export type TestUser = Awaited<ReturnType<ReturnType<typeof createHarness>['user']>>;

export const newBook = (title = 'Test book') => ({ title, termsAccepted: true as const });
export const tokenFrom = (link: string) => link.split('#')[1]!;
