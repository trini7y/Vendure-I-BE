import { Global, Module } from '@nestjs/common';
import { AppConfig } from '../../config/config.module';
import { Mailer, SmsSender } from './notification.interfaces';
import { ConsoleMailer, ConsoleSmsSender } from './console-notifications.service';
import { SmtpMailer } from './smtp-mailer.service';

@Global()
@Module({
  providers: [
    {
      provide: Mailer,
      inject: [AppConfig],
      useFactory: (config: AppConfig): Mailer =>
        config.get('MAILER_DRIVER') === 'smtp' ? new SmtpMailer(config) : new ConsoleMailer(config),
    },
    { provide: SmsSender, useClass: ConsoleSmsSender },
  ],
  exports: [Mailer, SmsSender],
})
export class NotificationsModule {}
