import { Global, Module } from '@nestjs/common';
import { VerdureTrace } from './trace.interface';
import { MockVerdureTrace } from './mock-trace.service';

@Global()
@Module({
  providers: [{ provide: VerdureTrace, useClass: MockVerdureTrace }],
  exports: [VerdureTrace],
})
export class TraceModule {}
