import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { apiEnvSchema, parseEnv } from '@storybook/shared';
import { ResendMailer } from './resend';

// A real HTTP server that plays Resend, so headers, body and failures are tested as they go over the wire.
type Seen = { url?: string; headers: IncomingMessage['headers']; body: unknown };
let seen: Seen[] = [];
let answers: number[] = [];
const server = createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', () => {
    seen.push({ url: req.url, headers: req.headers, body: JSON.parse(raw) });
    const status = answers.shift() ?? 200;
    if (status === 0) return req.socket.destroy(); // connection lost
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ message: 'secret-friend@example.com was refused' }));
  });
});
let mailer: ResendMailer;
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  mailer = new ResendMailer('re_test', 'Katha <hi@book.test>', `http://127.0.0.1:${port}`);
});
afterAll(() => server.close());
beforeEach(() => {
  seen = [];
  answers = [];
});
const two = [
  { to: 'a@x.test', subject: 'Hi', text: 'one' },
  { to: 'b@x.test', subject: 'Hi', text: 'two' },
];

describe('ResendMailer', () => {
  it('sends everyone their own message in one request, with the key and sender', async () => {
    await mailer.send(two, 'invite/1');
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe('/emails/batch');
    expect(seen[0]!.headers).toMatchObject({
      authorization: 'Bearer re_test',
      'idempotency-key': 'invite/1',
    });
    const from = 'Katha <hi@book.test>';
    expect(seen[0]!.body).toEqual([
      { from, to: ['a@x.test'], subject: 'Hi', text: 'one' },
      { from, to: ['b@x.test'], subject: 'Hi', text: 'two' },
    ]);
  });

  it('tries once more with the same key after a lost connection, a rate limit or a server error', async () => {
    for (const first of [0, 429, 503]) {
      seen = [];
      answers = [first, 200];
      await mailer.send(two, 'k');
      expect(seen.map((s) => s.headers['idempotency-key'])).toEqual(['k', 'k']);
    }
  });

  it('gives up on a refusal, and the error repeats no address', async () => {
    answers = [422];
    await expect(mailer.send(two, 'k')).rejects.toThrow(/^resend: HTTP 422$/);
    expect(seen).toHaveLength(1);
    answers = [500, 500];
    await expect(mailer.send(two, 'k')).rejects.toThrow('resend: HTTP 500');
  });

  it('the API does not start with resend chosen but no key or sender', () => {
    const base = {
      SUPABASE_URL: 'http://x.test',
      DATABASE_URL: 'http://x.test',
      APP_BASE_URL: 'http://x.test',
      STORAGE_ENDPOINT: 'http://x.test',
      STORAGE_REGION: 'r',
      STORAGE_BUCKET: 'b',
      STORAGE_ACCESS_KEY_ID: 'k',
      STORAGE_SECRET_ACCESS_KEY: 's',
      EMAIL_PROVIDER: 'resend',
    };
    expect(() => parseEnv(apiEnvSchema, base)).toThrow(/RESEND_API_KEY and EMAIL_FROM/);
    parseEnv(apiEnvSchema, { ...base, RESEND_API_KEY: 're_x', EMAIL_FROM: 'a <a@x.test>' });
  });
});
