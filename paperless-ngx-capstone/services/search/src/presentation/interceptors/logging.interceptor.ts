import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { Request, Response } from 'express';
import { CorrelationContextService } from '../../infrastructure/logging/correlation-context.service';

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  constructor(
    private readonly correlationContextService: CorrelationContextService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();

    const correlationId =
      this.correlationContextService.getCorrelationId() ||
      (req as Request & { correlationId?: string }).correlationId ||
      'corr-unknown';

    const { method, url } = req;
    const start = Date.now();

    return next.handle().pipe(
      tap({
        next: () => {
          const duration = Date.now() - start;
          const statusCode = res.statusCode;
          this.logger.log(
            `[${correlationId}] ${method} ${url} ${statusCode} - ${duration}ms`,
          );
        },
        error: (err: Error) => {
          const duration = Date.now() - start;
          this.logger.warn(
            `[${correlationId}] ${method} ${url} FAILED - ${duration}ms: ${err.message}`,
          );
        },
      }),
    );
  }
}

