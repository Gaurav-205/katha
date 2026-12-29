import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import { requestId } from 'hono/request-id';
import { secureHeaders } from 'hono/secure-headers';
import { timeout } from 'hono/timeout';
import { ApiError } from './lib/errors';
import { writeLimitPerAddress } from './lib/rate-limit';
import { noteDenial } from './lib/security-events';
import { assetRoutes } from './routes/assets';
import { bookRoutes } from './routes/book';
import { chapterRoutes } from './routes/chapters';
import { callRoutes } from './routes/calls';
import { callImportRoutes } from './routes/call-import';
import { claimRoutes } from './routes/claims';
import { deletionRoutes } from './routes/deletion';
import { editionRoutes } from './routes/editions';
import { contributionRoutes } from './routes/contributions';
import { invitationRoutes } from './routes/invitations';
import { orderRoutes } from './routes/orders';
import { outlineRoutes } from './routes/outlines';
import { memberRoutes } from './routes/members';
import { meRoutes } from './routes/me';
import { projectRoutes } from './routes/projects';
import { requestRoutes } from './routes/requests';
import { trackRoutes } from './routes/tracks';
import { transcriptRoutes } from './routes/transcripts';
import type { Deps, Env } from './deps';

// Files never pass through the API, only JSON.
const tooLarge = () => {
  throw new ApiError(413, 'too_large', 'That is too much text to save at once.');
};
const normalBody = bodyLimit({ maxSize: 256 * 1024, onError: tooLarge });
/** Only a call transcript may be longer. Hindi text takes three bytes a letter. */
const transcriptBody = bodyLimit({ maxSize: 2 * 1024 * 1024, onError: tooLarge });
const TRANSCRIPT_PATH = /^\/v1\/projects\/[^/]+\/calls\/[^/]+\/import$/;

const timedOut = () =>
  new HTTPException(504, {
    res: Response.json(
      { error: { code: 'timeout', message: 'That took too long. Please try again.' } },
      { status: 504 },
    ),
  });

export function createApp(deps: Deps) {
  const { log } = deps;
  const app = new Hono<Env>();

  app.use('*', requestId());
  app.use(
    '*',
    secureHeaders({
      // Answers are JSON: nothing may be loaded, framed or run from them.
      contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      crossOriginResourcePolicy: 'same-site',
      strictTransportSecurity: 'max-age=63072000; includeSubDomains',
      xFrameOptions: 'DENY',
    }),
  );
  app.use('*', cors({ origin: deps.appBaseUrl, allowHeaders: ['Authorization', 'Content-Type'] }));
  app.use('*', async (c, next) => {
    c.set('deps', deps);
    const start = Date.now();
    await next();
    // Path only, never query strings or bodies: they could carry tokens.
    log(
      `${c.get('requestId')} ${c.req.method} ${c.req.path} ${c.res.status} ${Date.now() - start}ms`,
    );
  });

  app.use(
    '/v1/*',
    timeout(30_000, timedOut),
    (c, next) => (TRANSCRIPT_PATH.test(c.req.path) ? transcriptBody : normalBody)(c, next),
    writeLimitPerAddress(600, 60),
    async (c, next) => {
      await next();
      if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'private, no-store');
    },
  );

  app.get('/health', async (c) => {
    const db = await deps.sql`select 1 as ok`.then((r) => r.length === 1).catch(() => false);
    return c.json({ ok: db, db }, db ? 200 : 503);
  });

  app.route('/', meRoutes);
  app.route('/', requestRoutes);
  app.route('/', projectRoutes);
  app.route('/', callRoutes);
  app.route('/', callImportRoutes);
  app.route('/', deletionRoutes);
  app.route('/', invitationRoutes);
  app.route('/', memberRoutes);
  app.route('/', contributionRoutes);
  app.route('/', assetRoutes);
  app.route('/', transcriptRoutes);
  app.route('/', claimRoutes);
  app.route('/', outlineRoutes);
  app.route('/', chapterRoutes);
  app.route('/', trackRoutes);
  app.route('/', bookRoutes);
  app.route('/', editionRoutes);
  app.route('/', orderRoutes);

  app.notFound((c) =>
    c.json({ error: { code: 'not_found', message: 'We could not find that.' } }, 404),
  );

  app.onError(async (err, c) => {
    const id = c.get('requestId');
    if (err instanceof ApiError) {
      if (err.status === 403 || err.status === 404)
        await noteDenial(c).catch((e: unknown) => log(`${id} denial not recorded: ${String(e)}`));
      return c.json(
        { error: { code: err.code, message: err.message, details: err.details, requestId: id } },
        err.status,
      );
    }
    if (err instanceof HTTPException) return err.getResponse();
    log(`${id} unhandled error: ${err instanceof Error ? err.stack : String(err)}`);
    return c.json(
      {
        error: {
          code: 'internal',
          message: 'Something went wrong on our side. Please try again.',
          requestId: id,
        },
      },
      500,
    );
  });

  return app;
}
