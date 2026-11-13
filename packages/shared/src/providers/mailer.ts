export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(msg: MailMessage): Promise<void>;
}

/** Dev mailer (TBD-12): prints the message instead of sending. Keeps a copy for tests. */
export class ConsoleMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  constructor(private readonly log: (line: string) => void = console.log) {}

  async send(msg: MailMessage) {
    this.sent.push(msg);
    this.log(`[mail] to=${msg.to} subject=${JSON.stringify(msg.subject)}\n${msg.text}`);
  }
}
