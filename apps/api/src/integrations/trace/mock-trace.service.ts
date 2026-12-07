import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { VerdureTrace, type ActivateAccessInput, type ActivateAccessResult } from './trace.interface';

@Injectable()
export class MockVerdureTrace extends VerdureTrace {
  private readonly logger = new Logger('VerdureTrace');

  activateAccess(input: ActivateAccessInput): Promise<ActivateAccessResult> {
    const failing = (process.env.TRACE_FAIL_EMAILS ?? '')
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean);

    if (failing.includes(input.customerEmail.toLowerCase())) {
      this.logger.warn(`[mock trace] simulated failure for ${input.customerEmail}`);
      return Promise.reject(new Error('Verdure Trace is unavailable (simulated)'));
    }

    const externalRef = `TRACE-${randomUUID().slice(0, 8).toUpperCase()}`;

    this.logger.log(
      `[mock trace] activated ${input.subscriptionReference} for ${input.customerEmail} ` +
        `on "${input.productTitle}" (${input.planName}) -> ${externalRef}`,
    );

    return Promise.resolve({ externalRef });
  }
}
