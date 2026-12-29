import type { MailMessage, Mailer } from '@storybook/shared';

const TIMEOUT_MS = 8_000;
const RETRY_AFTER_MS = 700;

/** Real email (P-06). One call to Resend's batch endpoint (100 messages at most), so 14 invitations are one request. */
export class ResendMailer implements Mailer {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly baseUrl = 'https://api.resend.com',
  ) {}

  async send(messages: MailMessage[], key: string) {
    const attempt = () =>
      fetch(`${this.baseUrl}/emails/batch`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
        },
        body: JSON.stringify(
          messages.map((m) => ({ from: this.from, to: [m.to], subject: m.subject, text: m.text })),
        ),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    // One more try when it may help. The key makes that safe even if the first try did get through.
    let res = await attempt().catch(() => null);
    if (!res || res.status === 429 || res.status >= 500) {
      await new Promise((r) => setTimeout(r, RETRY_AFTER_MS));
      res = await attempt();
    }
    // Never the response body: it can repeat addresses.
    if (!res.ok) throw new Error(`resend: HTTP ${res.status}`);
  }
}
