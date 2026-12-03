export interface CheckoutRequest {
  orderId: string;
  amountMinor: number;
  currency: string;
  /** Where the provider sends the buyer back after paying (the order page). */
  returnUrl: string;
}

export interface CheckoutSession {
  providerRef: string;
  redirectUrl: string;
}

export interface PaymentEvent {
  providerRef: string;
  status: 'authorised' | 'paid' | 'refunded' | 'failed';
}

/** TBD-11. Payment success never releases production on its own (D-11). */
export interface PaymentProvider {
  /** Path segment of the webhook URL: /v1/webhooks/payments/<name>. */
  readonly name: string;
  /** Request header that carries the webhook signature. */
  readonly signatureHeader: string;
  createCheckout(req: CheckoutRequest): Promise<CheckoutSession>;
  /** Verify signature and parse; throws on a bad signature. Null for well-signed events we do not act on. */
  parseWebhook(rawBody: string, signature: string | null): Promise<PaymentEvent | null>;
}

export class MockPaymentProvider implements PaymentProvider {
  readonly name = 'mock';
  readonly signatureHeader = 'x-signature';
  async createCheckout(req: CheckoutRequest): Promise<CheckoutSession> {
    return { providerRef: `mock_${req.orderId}`, redirectUrl: `/mock-checkout/${req.orderId}` };
  }

  async parseWebhook(rawBody: string, signature: string | null): Promise<PaymentEvent> {
    if (signature !== 'mock-signature') throw new Error('invalid webhook signature');
    const body = JSON.parse(rawBody) as Partial<PaymentEvent>;
    if (!body.providerRef || !body.status) throw new Error('invalid webhook body');
    return { providerRef: body.providerRef, status: body.status };
  }
}
