import { Injectable, Logger } from '@nestjs/common';
import { AppConfig } from '../../config/config.module';
import { Mailer, SmsSender, type EmailMessage, type SmsMessage } from './notification.interfaces';

@Injectable()
export class ConsoleMailer extends Mailer {
  private readonly logger = new Logger('Mailer');

  constructor(private readonly config: AppConfig) {
    super();
  }

  send(message: EmailMessage): Promise<void> {
    this.logger.log(
      `\n--- email ---\nfrom: ${this.config.get('MAIL_FROM')}\nto: ${message.to}\n` +
        `subject: ${message.subject}\n\n${message.body}\n` +
        (message.html ? `[html version: ${message.html.length} characters]\n` : '') +
        (message.attachments ?? []).map((a) => `[attached: ${a.filename}, ${a.contentType}, ${a.content.byteLength} bytes]\n`).join('') +
        `-------------`,
    );
    return Promise.resolve();
  }
}

@Injectable()
export class ConsoleSmsSender extends SmsSender {
  private readonly logger = new Logger('SmsSender');

  send(message: SmsMessage): Promise<void> {
    this.logger.log(`\n--- sms ---\nto: ${message.to}\n\n${message.body}\n-----------`);
    return Promise.resolve();
  }
}
