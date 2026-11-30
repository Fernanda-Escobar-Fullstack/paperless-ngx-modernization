import { Global, Module } from '@nestjs/common';
import { CorrelationContextService } from './correlation-context.service';
import { StructuredLogger } from './structured-logger.service';

@Global()
@Module({
  providers: [CorrelationContextService, StructuredLogger],
  exports: [CorrelationContextService, StructuredLogger],
})
export class CorrelationContextModule {}

