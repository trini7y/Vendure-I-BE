import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { AppConfig } from '../../config/config.module';
import { Mailer, type EmailMessage } from './notification.interfaces';

/** A dead mail server fails a send in seconds instead of holding up the request that sent it. */
const TIMEOUT_MS = 10_000;

/** Sends email through an SMTP server (MAILER_DRIVER=smtp). A failed send throws, as callers expect. */
@Injectable()
export class SmtpMailer extends Mailer implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Mailer');
  private readonly transport: Transporter;

  constructor(private readonly config: AppConfig) {
    super();
    const port = config.get('SMTP_PORT');
    const secure = config.get('SMTP_SECURE') ?? port === 465;
    const user = config.get('SMTP_USER');
    this.transport = createTransport({
      host: config.get('SMTP_HOST'),
      port,
      secure,
      // In production a password never crosses the network in the clear: STARTTLS is required.
      requireTLS: !secure && config.isProduction,
      auth: user ? { user, pass: config.get('SMTP_PASSWORD') } : undefined,
      connectionTimeout: TIMEOUT_MS,
      greetingTimeout: TIMEOUT_MS,
      socketTimeout: TIMEOUT_MS,
    });
  }

  /** Checks the server and sign-in at start-up, and only warns: the API still starts if mail is down. */
  onModuleInit(): void {
    this.transport.verify().then(
      () => this.logger.log(`Sending email through ${this.config.get('SMTP_HOST')}:${this.config.get('SMTP_PORT')}`),
      (error: unknown) =>
        this.logger.warn(
          `Cannot reach the mail server ${this.config.get('SMTP_HOST')}:${this.config.get('SMTP_PORT')}: ` +
            (error instanceof Error ? error.message : String(error)),
        ),
    );
  }

  onModuleDestroy(): void {
    this.transport.close();
  }

  async send(message: EmailMessage): Promise<void> {
    await this.transport.sendMail({
      from: this.config.get('MAIL_FROM'),
      to: message.to,
      replyTo: message.replyTo,
      subject: message.subject,
      text: message.body,
      html: message.html,
      attachments: message.attachments?.map((a) => ({
        filename: a.filename,
        contentType: a.contentType,
        content: a.content,
      })),
    });
  }
}
