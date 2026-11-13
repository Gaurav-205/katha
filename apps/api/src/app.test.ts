import { describe, expect, it } from 'vitest';
import { createApp } from './app';

const make = (db = true) => {
  const lines: string[] = [];
  const app = createApp({
    webOrigin: 'http://127.0.0.1:5173',
    checkDb: async () => db,
    log: (l) => lines.push(l),
  });
  return { app, lines };
};

describe('api shell', () => {
  it('health reports db up', async () => {
    const res = await make().app.request('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, db: true });
    expect(res.headers.get('X-Request-Id')).toBeTruthy();
  });

  it('health returns 503 when db is down', async () => {
    const res = await make(false).app.request('/health');
    expect(res.status).toBe(503);
  });

  it('validates bodies with zod and returns 400 with a code', async () => {
    const { app } = make();
    const bad = await app.request('/v1/_echo', {
      method: 'POST',
      body: JSON.stringify({ message: '' }),
    });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: { code: 'validation_failed' } });
    const notJson = await app.request('/v1/_echo', { method: 'POST', body: 'x' });
    expect(await notJson.json()).toMatchObject({ error: { code: 'invalid_json' } });
    const ok = await app.request('/v1/_echo', {
      method: 'POST',
      body: JSON.stringify({ message: 'hi' }),
    });
    expect(await ok.json()).toEqual({ message: 'hi' });
  });

  it('unknown routes are 404 with the standard error shape', async () => {
    const res = await make().app.request('/nope');
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: 'not_found' } });
  });

  it('does not log query strings', async () => {
    const { app, lines } = make();
    await app.request('/health?token=secret-token');
    expect(lines.join('\n')).not.toContain('secret-token');
  });
});
