import { Global, Logger, Module } from '@nestjs/common';
import { AppConfig } from '../../config/config.module';
import { PaymentProvider } from './payment-provider.interface';
import { MockPaymentProvider } from './mock-payment.provider';

@Global()
@Module({
  providers: [
    MockPaymentProvider,
    {
      provide: PaymentProvider,
      useFactory: (config: AppConfig, mock: MockPaymentProvider): PaymentProvider => {
        const available = new Map<string, PaymentProvider>([[mock.name, mock]]);
        const requested = config.get('PAYMENT_PROVIDER');
        const provider = available.get(requested);

        if (!provider) {
          throw new Error(
            `PAYMENT_PROVIDER is "${requested}", which is not registered. ` +
              `Available: ${[...available.keys()].join(', ')}.`,
          );
        }

        if (provider.name === 'mock' && config.isProduction) {
          throw new Error('The mock payment provider must not be used in production');
        }

        new Logger('PaymentsModule').log(`Payment provider: ${provider.name}`);
        return provider;
      },
      inject: [AppConfig, MockPaymentProvider],
    },
  ],
  exports: [PaymentProvider, MockPaymentProvider],
})
export class PaymentsIntegrationModule {}
