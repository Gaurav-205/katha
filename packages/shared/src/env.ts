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
  VITE_APP_NAME: z.string().default('Katha'),
  /** Where uploads and photos are served from, if not the Supabase URL. Only used to build the page's security policy. */
  VITE_STORAGE_ORIGIN: z.union([url, z.literal('')]).default(''),
  /** Cloudflare Turnstile site key (public). Empty = no bot check on sign-in. */
  VITE_TURNSTILE_SITE_KEY: z.string().default(''),
});

export const apiEnvSchema = z
  .object({
    SUPABASE_URL: url,
    DATABASE_URL: url,
    /** Login of the least-privilege `katha_api` role. Falls back to DATABASE_URL. */
    API_DATABASE_URL: z.union([url, z.literal('')]).default(''),
    /** Header the hosting proxy overwrites with the caller's address. Empty = use the socket address. */
    CLIENT_IP_HEADER: z.string().default(''),
    SECURITY_ALERT_EMAIL: z.union([z.string().email(), z.literal('')]).default(''),
    APP_BASE_URL: url,
    API_PORT: z.coerce.number().int().positive().default(8787),
    INVITE_TTL_DAYS: z.coerce.number().int().positive().default(14),
    EMAIL_PROVIDER: z.enum(['console', 'resend']).default('console'),
    RESEND_API_KEY: z.string().default(''),
    /** Sender on the domain verified at Resend, e.g. Katha <hello@example.com>. */
    EMAIL_FROM: z.string().default(''),
    /** Where new book requests are announced to the team. Empty = nowhere. */
    TEAM_EMAIL: z.union([z.string().email(), z.literal('')]).default(''),
    PAYMENT_PROVIDER: z.enum(['mock', 'razorpay']).default('mock'),
    RAZORPAY_KEY_ID: z.string().default(''),
    RAZORPAY_KEY_SECRET: z.string().default(''),
    PAYMENT_WEBHOOK_SECRET: z.string().default(''),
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
  })
  .refine(
    (e) =>
      e.PAYMENT_PROVIDER === 'mock' ||
      (e.RAZORPAY_KEY_ID && e.RAZORPAY_KEY_SECRET && e.PAYMENT_WEBHOOK_SECRET),
    {
      message:
        'RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and PAYMENT_WEBHOOK_SECRET are required for razorpay',
      path: ['PAYMENT_PROVIDER'],
    },
  )
  .refine((e) => e.EMAIL_PROVIDER === 'console' || (e.RESEND_API_KEY && e.EMAIL_FROM), {
    message: 'RESEND_API_KEY and EMAIL_FROM are required for resend',
    path: ['EMAIL_PROVIDER'],
  });

export const workerEnvSchema = z
  .object({
    DATABASE_URL: url,
    /** Login of the least-privilege `katha_worker` role. Falls back to DATABASE_URL. */
    WORKER_DATABASE_URL: z.union([url, z.literal('')]).default(''),
    /** Most one book may spend at AI providers in 24 hours, in millionths of a US dollar. Default US$ 10. */
    AI_DAILY_CAP_MICROS: z.coerce.number().int().positive().default(10_000_000),
    WORKER_ID: nonEmpty.default('worker-local-1'),
    WORKER_LEASE_SECONDS: z.coerce.number().int().min(5).default(120),
    WORKER_POLL_MS: z.coerce.number().int().min(50).default(1000),
    WORKER_AI_CONCURRENCY: z.coerce.number().int().positive().default(2),
    WORKER_MEDIA_CONCURRENCY: z.coerce.number().int().positive().default(1),
    AI_TEXT_PROVIDER: z.enum(['mock', 'anthropic']).default('mock'),
    /** Empty means the adapter default (claude-opus-5-5). Credentials: ANTHROPIC_API_KEY, read by the SDK. */
    AI_TEXT_MODEL: z.string().default(''),
    TRANSCRIBE_PROVIDER: z.enum(['mock', 'sarvam', 'deepgram']).default('mock'),
    TRANSCRIBE_API_KEY: z.string().default(''),
    /** Mock only: pretend transcription takes this long (to try restarts). */
    TRANSCRIBE_MOCK_DELAY_MS: z.coerce.number().int().min(0).default(0),
    ...storageEnv,
  })
  .refine((e) => e.TRANSCRIBE_PROVIDER === 'mock' || e.TRANSCRIBE_API_KEY !== '', {
    message: 'TRANSCRIBE_API_KEY is required when TRANSCRIBE_PROVIDER is not mock',
    path: ['TRANSCRIBE_API_KEY'],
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
