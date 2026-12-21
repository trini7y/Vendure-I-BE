export interface EmailAttachment {
  filename: string;
  contentType: string;
  content: Buffer;
}

export interface EmailMessage {
  to: string;
  subject: string;
  body: string;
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
