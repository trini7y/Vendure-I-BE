import { Global, Module } from '@nestjs/common';
import { Mailer, SmsSender } from './notification.interfaces';
import { ConsoleMailer, ConsoleSmsSender } from './console-notifications.service';

@Global()
@Module({
  providers: [
    { provide: Mailer, useClass: ConsoleMailer },
    { provide: SmsSender, useClass: ConsoleSmsSender },
  ],
  exports: [Mailer, SmsSender],
})
export class NotificationsModule {}
