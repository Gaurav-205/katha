export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  /**
   * Sends each person their own message; nobody sees who else got one. Throws if the provider did not accept them.
   * `key` names this exact mailing, so sending it again within a day does not deliver it twice.
   */
  send(messages: MailMessage[], key: string): Promise<void>;
}

/** Dev mailer (TBD-12): logs recipient and subject only (bodies may hold invite links). Keeps a copy for tests. */
export class ConsoleMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  constructor(private readonly log: (line: string) => void = console.log) {}

  async send(messages: MailMessage[]) {
    for (const msg of messages) {
      this.sent.push(msg);
      this.log(`[mail] to=${msg.to} subject=${JSON.stringify(msg.subject)} (body not logged)`);
    }
  }
}
