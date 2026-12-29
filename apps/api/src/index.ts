import { serve } from '@hono/node-server';
import postgres from 'postgres';
import { apiEnvSchema, ConsoleMailer, MockPaymentProvider, parseEnv } from '@storybook/shared';
import { s3StoreFromEnv } from '@storybook/shared/s3';
import { createApp } from './app';
import { RazorpayPaymentProvider } from './lib/razorpay';
import { ResendMailer } from './lib/resend';
import { supabaseTokenVerifier } from './lib/verify-token';

const env = parseEnv(apiEnvSchema, process.env);

const app = createApp({
  sql: postgres(env.API_DATABASE_URL || env.DATABASE_URL, { max: 10 }),
  verifyToken: supabaseTokenVerifier(env.SUPABASE_URL),
  // P-06: Resend for real mail; the console in local dev and tests.
  mailer:
    env.EMAIL_PROVIDER === 'resend'
      ? new ResendMailer(env.RESEND_API_KEY, env.EMAIL_FROM)
      : new ConsoleMailer(),
  store: s3StoreFromEnv(env),
  // D-14: Razorpay for India; the mock in local dev and tests.
  payments:
    env.PAYMENT_PROVIDER === 'razorpay'
      ? new RazorpayPaymentProvider(
          env.RAZORPAY_KEY_ID,
          env.RAZORPAY_KEY_SECRET,
          env.PAYMENT_WEBHOOK_SECRET,
        )
      : new MockPaymentProvider(),
  pricing: { pricePerCopyMinor: env.ORDER_PRICE_MINOR, currency: env.ORDER_CURRENCY },
  appBaseUrl: env.APP_BASE_URL,
  inviteTtlDays: env.INVITE_TTL_DAYS,
  textModelId: `${env.AI_TEXT_PROVIDER}/${env.AI_TEXT_MODEL || 'default'}`,
  clientIpHeader: env.CLIENT_IP_HEADER,
  alertEmail: env.SECURITY_ALERT_EMAIL,
  teamEmail: env.TEAM_EMAIL,
  log: console.log,
});

serve({ fetch: app.fetch, port: env.API_PORT, hostname: '0.0.0.0' }, (info) => {
  console.log(`api listening on http://127.0.0.1:${info.port}`);
});
