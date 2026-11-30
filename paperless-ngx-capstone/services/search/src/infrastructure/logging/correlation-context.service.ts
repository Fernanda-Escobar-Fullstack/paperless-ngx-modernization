import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';

export interface CorrelationContext {
  correlationId: string;
  source?: 'http' | 'event' | 'internal';
  traceparent?: string;
  metadata?: Record<string, unknown>;
}

@Injectable()
export class CorrelationContextService {
  private readonly asyncLocalStorage =
    new AsyncLocalStorage<CorrelationContext>();

  run<T>(context: CorrelationContext, fn: () => T): T {
    return this.asyncLocalStorage.run(context, fn);
  }

  get(): CorrelationContext | undefined {
    return this.asyncLocalStorage.getStore();
  }

  getCorrelationId(): string | undefined {
    return this.asyncLocalStorage.getStore()?.correlationId;
  }

  getTraceparent(): string | undefined {
    return this.asyncLocalStorage.getStore()?.traceparent;
  }

  formatPrefix(): string {
    const id = this.getCorrelationId();
    return id ? `[${id}] ` : '[no-correlation-id] ';
  }
}

