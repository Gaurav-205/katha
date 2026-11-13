export interface CheckoutRequest {
  orderId: string;
  amountMinor: number;
  currency: string;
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
  createCheckout(req: CheckoutRequest): Promise<CheckoutSession>;
  /** Verify signature and parse; throws on a bad signature. */
  parseWebhook(rawBody: string, signature: string | null): Promise<PaymentEvent>;
}

export class MockPaymentProvider implements PaymentProvider {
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
