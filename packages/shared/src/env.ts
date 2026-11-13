import { z } from 'zod';

// Names match .env.example. Server schemas must never be imported by apps/web.
const url = z.string().url();
const nonEmpty = z.string().min(1);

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
