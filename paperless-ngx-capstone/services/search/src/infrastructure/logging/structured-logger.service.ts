import { ConsoleLogger, Injectable, Scope } from '@nestjs/common';
import { CorrelationContextService } from './correlation-context.service';

@Injectable({ scope: Scope.TRANSIENT })
export class StructuredLogger extends ConsoleLogger {
  constructor(
    context?: string,
    private readonly correlationContext?: CorrelationContextService,
  ) {
    super(context || 'Application');
  }

  protected formatPid(pid: number): string {
    const correlationPrefix = this.correlationContext?.formatPrefix() || '';
    return `${super.formatPid(pid)} ${correlationPrefix}`.trim();
  }

  log(message: unknown, ...optionalParams: unknown[]): void {
    if (process.env.NODE_ENV === 'production') {
      this.logJson('INFO', message, optionalParams);
      return;
    }
    super.log(message, ...optionalParams);
  }

  error(message: unknown, stack?: string, ...optionalParams: unknown[]): void {
    if (process.env.NODE_ENV === 'production') {
      this.logJson('ERROR', message, optionalParams, stack);
      return;
    }
    super.error(message, stack, ...optionalParams);
  }

  warn(message: unknown, ...optionalParams: unknown[]): void {
    if (process.env.NODE_ENV === 'production') {
      this.logJson('WARN', message, optionalParams);
      return;
    }
    super.warn(message, ...optionalParams);
  }

  debug(message: unknown, ...optionalParams: unknown[]): void {
    if (process.env.NODE_ENV === 'production') {
      this.logJson('DEBUG', message, optionalParams);
      return;
    }
    super.debug(message, ...optionalParams);
  }

  private logJson(
    level: string,
    message: unknown,
    params: unknown[],
    stack?: string,
  ): void {
    const payload = {
      timestamp: new Date().toISOString(),
      level,
      context: this.context,
      correlationId: this.correlationContext?.getCorrelationId() || null,
      message: typeof message === 'string' ? message : JSON.stringify(message),
      stack,
      extra: params.length > 0 ? params : undefined,
    };
    process.stdout.write(JSON.stringify(payload) + '\n');
  }
}

