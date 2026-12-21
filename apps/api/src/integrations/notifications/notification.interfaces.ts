export interface EmailAttachment {
  filename: string;
  contentType: string;
  content: Buffer;
}

export interface EmailMessage {
  to: string;
  subject: string;
  /** Plain text: always sent, for mail clients that do not show HTML. */
  body: string;
  /** The same message as HTML, when it has one. */
  html?: string;
  replyTo?: string;
  attachments?: EmailAttachment[];
}

export interface SmsMessage {
  to: string;
  body: string;
}

export abstract class Mailer {
  abstract send(message: EmailMessage): Promise<void>;
}

export abstract class SmsSender {
  abstract send(message: SmsMessage): Promise<void>;
}
