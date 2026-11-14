import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { requestId } from 'hono/request-id';
import { ApiError } from './lib/errors';
import { assetRoutes } from './routes/assets';
import { bookRoutes } from './routes/book';
import { chapterRoutes } from './routes/chapters';
import { claimRoutes } from './routes/claims';
import { editionRoutes } from './routes/editions';
import { contributionRoutes } from './routes/contributions';
import { invitationRoutes } from './routes/invitations';
import { orderRoutes } from './routes/orders';
import { outlineRoutes } from './routes/outlines';
import { memberRoutes } from './routes/members';
import { meRoutes } from './routes/me';
import { projectRoutes } from './routes/projects';
import { trackRoutes } from './routes/tracks';
import { transcriptRoutes } from './routes/transcripts';
import type { Deps, Env } from './deps';

export function createApp(deps: Deps) {
  const { log } = deps;
  const app = new Hono<Env>();

  app.use('*', requestId());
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

  app.get('/health', async (c) => {
    const db = await deps.sql`select 1 as ok`.then((r) => r.length === 1).catch(() => false);
    return c.json({ ok: db, db }, db ? 200 : 503);
  });

  app.route('/', meRoutes);
  app.route('/', projectRoutes);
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

  app.onError((err, c) => {
    const id = c.get('requestId');
    if (err instanceof ApiError) {
      return c.json(
        { error: { code: err.code, message: err.message, details: err.details, requestId: id } },
        err.status,
      );
    }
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
