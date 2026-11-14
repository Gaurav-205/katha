import type { Sql } from 'postgres';
import { MockPaymentProvider, ConsoleMailer, MemoryObjectStore } from '@storybook/shared';
import { describe, expect, it } from 'vitest';
import { createApp } from './app';

// Fake sql: only the health check touches it in these tests.
const fakeSql = (up: boolean) =>
  (() => (up ? Promise.resolve([{ ok: 1 }]) : Promise.reject(new Error('down')))) as unknown as Sql;

const make = (db = true) => {
  const lines: string[] = [];
  const app = createApp({
    sql: fakeSql(db),
    verifyToken: async () => {
      throw new Error('invalid');
    },
    mailer: new ConsoleMailer(() => {}),
    store: new MemoryObjectStore(),
    appBaseUrl: 'http://127.0.0.1:5173',
    inviteTtlDays: 14,
    textModelId: 'mock/default',
    payments: new MockPaymentProvider(),
    pricing: { pricePerCopyMinor: 399900, currency: 'INR' },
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
    expect((await make(false).app.request('/health')).status).toBe(503);
  });

  it('write routes need a valid sign-in', async () => {
    const { app } = make();
    const none = await app.request('/v1/projects', { method: 'POST', body: '{}' });
    expect(none.status).toBe(401);
    const bad = await app.request('/v1/projects', {
      method: 'POST',
      body: '{}',
      headers: { Authorization: 'Bearer x' },
    });
    expect(await bad.json()).toMatchObject({ error: { code: 'unauthenticated' } });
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
