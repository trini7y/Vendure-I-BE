export interface EmailMessage {
  to: string;
  subject: string;
  body: string;
  replyTo?: string;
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
