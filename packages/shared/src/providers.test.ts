import { describe, expect, it } from 'vitest';
import {
  ConsoleMailer,
  MemoryObjectStore,
  MockPaymentProvider,
  MockTextModel,
  MockTranscriber,
  apiEnvSchema,
  parseEnv,
} from './index';

describe('mock providers', () => {
  it('memory store round-trips and deletes', async () => {
    const store = new MemoryObjectStore();
    await store.put('k', new Uint8Array([1, 2, 3]), 'image/jpeg');
    expect(await store.head('k')).toEqual({ size: 3, contentType: 'image/jpeg' });
    await store.delete('k');
    expect(await store.head('k')).toBeNull();
  });

  it('text model refuses unknown prompts instead of inventing output', async () => {
    const model = new MockTextModel({ 'a.v1': '{"ok":true}' });
    await expect(
      model.complete({ promptId: 'a.v1', system: '', user: '', maxTokens: 10 }),
    ).resolves.toMatchObject({
      text: '{"ok":true}',
      provider: 'mock',
    });
    await expect(
      model.complete({ promptId: 'b.v1', system: '', user: '', maxTokens: 10 }),
    ).rejects.toThrow(/no fixture/);
  });

  it('transcriber is deterministic', async () => {
    const t = new MockTranscriber();
    const req = {
      audio: new Uint8Array(10),
      mimeType: 'audio/webm',
      language: 'en',
      hints: [],
      durationMs: 5000,
    };
    expect(await t.transcribe(req)).toEqual(await t.transcribe(req));
  });

  it('console mailer records messages', async () => {
    const lines: string[] = [];
    const m = new ConsoleMailer((l) => lines.push(l));
    await m.send([{ to: 'a@x.test', subject: 'Hi', text: 'body' }]);
    expect(m.sent).toHaveLength(1);
    expect(lines[0]).toContain('a@x.test');
  });

  it('payment webhook rejects a bad signature', async () => {
    const p = new MockPaymentProvider();
    const body = JSON.stringify({ providerRef: 'r1', status: 'paid' });
    await expect(p.parseWebhook(body, 'nope')).rejects.toThrow(/signature/);
    await expect(p.parseWebhook(body, 'mock-signature')).resolves.toEqual({
      providerRef: 'r1',
      status: 'paid',
    });
  });
});

describe('parseEnv', () => {
  it('names missing variables without printing values', () => {
    expect(() => parseEnv(apiEnvSchema, { RAZORPAY_KEY_SECRET: 'super-secret' })).toThrow(
      /SUPABASE_URL/,
    );
    try {
      parseEnv(apiEnvSchema, { RAZORPAY_KEY_SECRET: 'super-secret' });
    } catch (e) {
      expect(String(e)).not.toContain('super-secret');
    }
  });
});
