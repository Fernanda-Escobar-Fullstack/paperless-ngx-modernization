import { Injectable, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import * as crypto from 'crypto';
import { CorrelationContextService } from '../../infrastructure/logging/correlation-context.service';

@Injectable()
export class CorrelationIdMiddleware implements NestMiddleware {
  constructor(
    private readonly correlationContextService: CorrelationContextService,
  ) {}

  use(req: Request, res: Response, next: NextFunction): void {
    const rawHeader =
      req.headers['x-correlation-id'] || req.headers['x-request-id'];

    const raw =
      typeof rawHeader === 'string'
        ? rawHeader.trim()
        : Array.isArray(rawHeader)
          ? rawHeader[0]?.trim()
          : undefined;

    const isValid =
      typeof raw === 'string' &&
      raw.length >= 8 &&
      raw.length <= 128 &&
      /^[a-zA-Z0-9_\-.:]+$/.test(raw);

    const correlationId = isValid
      ? (raw as string)
      : `corr-${crypto.randomUUID()}`;

    (req as Request & { correlationId?: string }).correlationId =
      correlationId;
    res.setHeader('X-Correlation-ID', correlationId);

    const traceparent =
      typeof req.headers['traceparent'] === 'string'
        ? req.headers['traceparent']
        : undefined;

    this.correlationContextService.run(
      {
        correlationId,
        source: 'http',
        traceparent,
      },
      () => {
        next();
      },
    );
  }
}
