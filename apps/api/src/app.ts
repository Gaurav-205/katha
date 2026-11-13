import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { requestId, type RequestIdVariables } from 'hono/request-id';
import { z } from 'zod';
import { ApiError } from './lib/errors';
import { parseBody } from './lib/validate';

export interface AppOptions {
  /** Allowed browser origin (APP_BASE_URL). */
  webOrigin: string;
  /** Returns true when the database answers. */
  checkDb: () => Promise<boolean>;
  log?: (line: string) => void;
}

export function createApp(opts: AppOptions) {
  const log = opts.log ?? console.log;
  const app = new Hono<{ Variables: RequestIdVariables }>();

  app.use('*', requestId());
  app.use('*', cors({ origin: opts.webOrigin, allowHeaders: ['Authorization', 'Content-Type'] }));
  app.use('*', async (c, next) => {
    const start = Date.now();
    await next();
    // Path only, never query strings: they could carry tokens.
    log(
      `${c.get('requestId')} ${c.req.method} ${c.req.path} ${c.res.status} ${Date.now() - start}ms`,
    );
  });

  app.get('/health', async (c) => {
    const db = await opts.checkDb().catch(() => false);
    return c.json({ ok: db, db }, db ? 200 : 503);
  });

  // Dev-only echo route proving the zod helper and error shape. Remove when real routes exist (M1).
  app.post('/v1/_echo', async (c) => {
    const body = await parseBody(c, z.object({ message: z.string().min(1).max(200) }));
    return c.json({ message: body.message });
  });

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
