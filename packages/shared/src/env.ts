import { z } from 'zod';

// Names match .env.example. Server schemas must never be imported by apps/web.
const url = z.string().url();
const nonEmpty = z.string().min(1);

const storageEnv = {
  STORAGE_ENDPOINT: url,
  /** Optional browser-facing endpoint for presigned URLs (phone testing over the LAN). */
  STORAGE_PUBLIC_ENDPOINT: z.union([url, z.literal('')]).optional(),
  STORAGE_REGION: nonEmpty,
  STORAGE_BUCKET: nonEmpty,
  STORAGE_ACCESS_KEY_ID: nonEmpty,
  STORAGE_SECRET_ACCESS_KEY: nonEmpty,
  STORAGE_FORCE_PATH_STYLE: z.stringbool().default(true),
};

export const webEnvSchema = z.object({
  VITE_SUPABASE_URL: url,
  VITE_SUPABASE_PUBLISHABLE_KEY: nonEmpty,
  VITE_API_URL: url,
  VITE_APP_NAME: z.string().default('StoryBook'),
});

export const apiEnvSchema = z.object({
  SUPABASE_URL: url,
  SUPABASE_SECRET_KEY: nonEmpty,
  DATABASE_URL: url,
  APP_BASE_URL: url,
  API_PORT: z.coerce.number().int().positive().default(8787),
  INVITE_TTL_DAYS: z.coerce.number().int().positive().default(14),
  EMAIL_PROVIDER: z.enum(['console']).default('console'),
  PAYMENT_PROVIDER: z.enum(['mock']).default('mock'),
  /** Part of AI job idempotency keys, so switching model re-runs work. */
  AI_TEXT_PROVIDER: z.enum(['mock', 'anthropic']).default('mock'),
  AI_TEXT_MODEL: z.string().default(''),
  /** TBD-01 placeholders: price per copy in minor units and currency. Market decides real values. */
  ORDER_PRICE_MINOR: z.coerce.number().int().nonnegative().default(399900),
  ORDER_CURRENCY: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .default('INR'),
  ...storageEnv,
});

export const workerEnvSchema = z.object({
  DATABASE_URL: url,
  WORKER_ID: nonEmpty.default('worker-local-1'),
  WORKER_LEASE_SECONDS: z.coerce.number().int().min(5).default(120),
  WORKER_POLL_MS: z.coerce.number().int().min(50).default(1000),
  WORKER_AI_CONCURRENCY: z.coerce.number().int().positive().default(2),
  WORKER_MEDIA_CONCURRENCY: z.coerce.number().int().positive().default(1),
  AI_TEXT_PROVIDER: z.enum(['mock']).default('mock'),
  TRANSCRIBE_PROVIDER: z.enum(['mock']).default('mock'),
  /** Mock only: pretend transcription takes this long (to try restarts). */
  TRANSCRIBE_MOCK_DELAY_MS: z.coerce.number().int().min(0).default(0),
  ...storageEnv,
});

export type WebEnv = z.infer<typeof webEnvSchema>;
export type ApiEnv = z.infer<typeof apiEnvSchema>;
export type WorkerEnv = z.infer<typeof workerEnvSchema>;

/** Parse env and throw one readable error listing every missing or bad name (values never printed). */
export function parseEnv<T extends z.ZodTypeAny>(
  schema: T,
  source: Record<string, unknown>,
): z.infer<T> {
  const result = schema.safeParse(source);
  if (!result.success) {
    const names = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    throw new Error(
      `Invalid environment. Check .env against .env.example:\n  ${names.join('\n  ')}`,
    );
  }
  return result.data;
}
