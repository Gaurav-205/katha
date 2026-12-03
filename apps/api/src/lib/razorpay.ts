import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type {
  CheckoutRequest,
  CheckoutSession,
  PaymentEvent,
  PaymentProvider,
} from '@storybook/shared';

const linkSchema = z.object({ id: z.string(), short_url: z.string().url() });

const webhookSchema = z.object({
  event: z.string(),
  payload: z.object({
    payment_link: z.object({ entity: z.object({ id: z.string() }) }).optional(),
  }),
});

/** Razorpay payment-link events we act on. Refunds are done by staff in the Razorpay dashboard for now. */
const STATUS: Record<string, PaymentEvent['status']> = {
  'payment_link.paid': 'paid',
  'payment_link.cancelled': 'failed',
  'payment_link.expired': 'failed',
};

/**
 * TBD-11 (D-14): Razorpay hosted Payment Links for India. The buyer pays on Razorpay's page; the webhook,
 * signed with HMAC-SHA256 of the raw body, is the only thing that changes payment status.
 */
export class RazorpayPaymentProvider implements PaymentProvider {
  readonly name = 'razorpay';
  readonly signatureHeader = 'x-razorpay-signature';

  constructor(
    private readonly keyId: string,
    private readonly keySecret: string,
    private readonly webhookSecret: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async createCheckout(req: CheckoutRequest): Promise<CheckoutSession> {
    const res = await this.fetchFn('https://api.razorpay.com/v1/payment_links', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64')}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: req.amountMinor,
        currency: req.currency,
        accept_partial: false,
        reference_id: req.orderId.replaceAll('-', ''), // 32 chars; Razorpay allows 40
        description: 'StoryBook order',
        callback_url: req.returnUrl,
        callback_method: 'get',
      }),
    });
    if (!res.ok) throw new Error(`razorpay payment link failed: HTTP ${res.status}`);
    const link = linkSchema.parse(await res.json());
    return { providerRef: link.id, redirectUrl: link.short_url };
  }

  async parseWebhook(rawBody: string, signature: string | null): Promise<PaymentEvent | null> {
    const expected = createHmac('sha256', this.webhookSecret).update(rawBody).digest();
    const given = Buffer.from(signature ?? '', 'hex');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw new Error('invalid webhook signature');
    }
    const body = webhookSchema.parse(JSON.parse(rawBody));
    const status = STATUS[body.event];
    const id = body.payload.payment_link?.entity.id;
    return status && id ? { providerRef: id, status } : null;
  }
}
