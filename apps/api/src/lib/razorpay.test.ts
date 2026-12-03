import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { RazorpayPaymentProvider } from './razorpay';

const sign = (body: string) => createHmac('sha256', 'whsec').update(body).digest('hex');

describe('RazorpayPaymentProvider', () => {
  it('creates a payment link with basic auth and returns its id and URL', async () => {
    let sent: { url: string; init: RequestInit } | undefined;
    const fetchFn = (async (url: string, init: RequestInit) => {
      sent = { url, init };
      return new Response(JSON.stringify({ id: 'plink_1', short_url: 'https://rzp.io/i/abc' }));
    }) as unknown as typeof fetch;
    const p = new RazorpayPaymentProvider('key', 'secret', 'whsec', fetchFn);
    const r = await p.createCheckout({
      orderId: '0b0e2f5c-1a2b-4c3d-8e9f-001122334455',
      amountMinor: 399900,
      currency: 'INR',
      returnUrl: 'https://app.example/books/p1/order',
    });
    expect(r).toEqual({ providerRef: 'plink_1', redirectUrl: 'https://rzp.io/i/abc' });
    const body = JSON.parse(String(sent!.init.body));
    expect(body).toMatchObject({
      amount: 399900,
      currency: 'INR',
      accept_partial: false,
      callback_method: 'get',
    });
    expect(body.reference_id).toHaveLength(32);
    expect(new Headers(sent!.init.headers).get('authorization')).toBe(
      `Basic ${Buffer.from('key:secret').toString('base64')}`,
    );
  });

  it('accepts a correctly signed paid event and maps expiry to failed', async () => {
    const p = new RazorpayPaymentProvider('k', 's', 'whsec');
    const paid = JSON.stringify({
      event: 'payment_link.paid',
      payload: { payment_link: { entity: { id: 'plink_1' } } },
    });
    expect(await p.parseWebhook(paid, sign(paid))).toEqual({
      providerRef: 'plink_1',
      status: 'paid',
    });
    const exp = JSON.stringify({
      event: 'payment_link.expired',
      payload: { payment_link: { entity: { id: 'plink_1' } } },
    });
    expect(await p.parseWebhook(exp, sign(exp))).toEqual({
      providerRef: 'plink_1',
      status: 'failed',
    });
  });

  it('rejects bad or missing signatures and ignores other events', async () => {
    const p = new RazorpayPaymentProvider('k', 's', 'whsec');
    const body = JSON.stringify({ event: 'payment_link.paid', payload: {} });
    await expect(p.parseWebhook(body, 'deadbeef')).rejects.toThrow('invalid webhook signature');
    await expect(p.parseWebhook(body, null)).rejects.toThrow('invalid webhook signature');
    const other = JSON.stringify({ event: 'order.paid', payload: {} });
    expect(await p.parseWebhook(other, sign(other))).toBeNull();
  });
});
