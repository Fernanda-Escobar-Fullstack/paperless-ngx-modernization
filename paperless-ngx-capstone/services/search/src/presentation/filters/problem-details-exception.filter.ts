import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Request, Response } from 'express';

import * as crypto from 'crypto';

@Catch()
export class ProblemDetailsExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let detail = 'An unexpected internal error occurred.';
    let code = 'INTERNAL_ERROR';
    let errors: Array<{ field: string; message: string }> | undefined;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const res = exception.getResponse();
      if (typeof res === 'string') {
        detail = res;
      } else if (typeof res === 'object' && res !== null) {
        const resObj = res as Record<string, unknown>;
        if (Array.isArray(resObj['message'])) {
          detail = (resObj['message'] as string[]).join('; ');
          errors = (resObj['message'] as string[]).map((msg: string) => {
            const field = msg.split(' ')[0] || 'field';
            return { field, message: msg };
          });
          code = 'VALIDATION_ERROR';
        } else {
          detail = String(resObj['message'] || exception.message);
        }
        if (resObj['error'] && code === 'INTERNAL_ERROR') {
          code = String(resObj['error']).toUpperCase().replace(/\s+/g, '_');
        }
      }
    } else if (exception instanceof Error) {
      detail = exception.message;
    }

    if (status === HttpStatus.BAD_REQUEST && code === 'INTERNAL_ERROR') {
      code = 'INVALID_PARAMETER';
    } else if (status === HttpStatus.NOT_FOUND) {
      code = 'NOT_FOUND';
    } else if (status === HttpStatus.UNAUTHORIZED) {
      code = 'UNAUTHENTICATED';
    } else if (status === HttpStatus.FORBIDDEN) {
      code = 'FORBIDDEN';
    } else if (status === HttpStatus.UNPROCESSABLE_ENTITY) {
      code = 'UNPROCESSABLE_ENTITY';
    } else if (status === HttpStatus.SERVICE_UNAVAILABLE) {
      code = 'SERVICE_UNAVAILABLE';
    }

    const reqWithCorr = request as Request & { correlationId?: string };
    const correlationId =
      (request.headers['x-correlation-id'] as string) ||
      reqWithCorr.correlationId ||
      `corr-${crypto.randomUUID()}`;

    response.setHeader('X-Correlation-ID', correlationId);
    if (status === 503 || status === 429) {
      response.setHeader('Retry-After', '3');
    }

    const titleMap: Record<number, string> = {
      400: 'Bad Request',
      401: 'Unauthorized',
      403: 'Forbidden',
      404: 'Not Found',
      409: 'Conflict',
      422: 'Unprocessable Entity',
      429: 'Too Many Requests',
      500: 'Internal Server Error',
      503: 'Service Unavailable',
    };

    const problem = {
      type: 'about:blank',
      title: titleMap[status] || 'Error',
      status,
      detail,
      instance: request.url,
      code,
      correlationId,
      ...(errors ? { errors } : {}),
    };

    response
      .status(status)
      .contentType('application/problem+json')
      .json(problem);
  }
}
