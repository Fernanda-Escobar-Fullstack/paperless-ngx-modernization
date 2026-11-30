import type { NextFunction, Request, Response } from 'express';
import { trace } from '@opentelemetry/api';
import {
  httpRequestDurationSeconds,
  httpRequestsTotal,
} from './metrics.registry';

function routeTemplate(request: Request): string {
  if (request.route?.path) {
    const route = Array.isArray(request.route.path)
      ? request.route.path.join('|')
      : request.route.path;
    return `${request.baseUrl}${route}` || '/';
  }

  // Avoid putting IDs or arbitrary URL input into Prometheus labels.
  return request.path
    .replace(/\/[0-9]+(?=\/|$)/g, '/:id')
    .replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}(?=\/|$)/gi, '/:id');
}

export function requestMetricsMiddleware(
  request: Request,
  response: Response,
  next: NextFunction,
): void {
  const correlationId = request.header('x-correlation-id');
  if (correlationId && /^[A-Za-z0-9._:-]{8,128}$/.test(correlationId)) {
    trace.getActiveSpan()?.setAttribute('correlation.id', correlationId);
  }
  if (request.path === '/metrics' || request.path.startsWith('/health')) {
    next();
    return;
  }

  const startedAt = process.hrtime.bigint();
  response.once('finish', () => {
    const labels = {
      method: request.method,
      route: routeTemplate(request),
      status_code: String(response.statusCode),
    };
    httpRequestsTotal.inc(labels);
    httpRequestDurationSeconds.observe(
      labels,
      Number(process.hrtime.bigint() - startedAt) / 1_000_000_000,
    );
  });
  next();
}
