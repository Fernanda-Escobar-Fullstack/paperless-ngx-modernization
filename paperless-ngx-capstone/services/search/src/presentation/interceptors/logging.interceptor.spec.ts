import { ExecutionContext, CallHandler } from '@nestjs/common';
import { of } from 'rxjs';
import { LoggingInterceptor } from './logging.interceptor';
import { CorrelationContextService } from '../../infrastructure/logging/correlation-context.service';

describe('LoggingInterceptor (US-11.6)', () => {
  let interceptor: LoggingInterceptor;
  let contextService: CorrelationContextService;

  beforeEach(() => {
    contextService = new CorrelationContextService();
    interceptor = new LoggingInterceptor(contextService);
  });

  it('intercepts request and completes successfully with correlation logging', (done) => {
    const mockRequest = {
      method: 'GET',
      url: '/v1/search/documents',
    };
    const mockResponse = {
      statusCode: 200,
    };

    const mockExecutionContext = {
      switchToHttp: () => ({
        getRequest: () => mockRequest,
        getResponse: () => mockResponse,
      }),
    } as unknown as ExecutionContext;

    const mockCallHandler: CallHandler = {
      handle: () => of({ success: true }),
    };

    contextService.run({ correlationId: 'corr-intercept-123' }, () => {
      interceptor.intercept(mockExecutionContext, mockCallHandler).subscribe({
        next: (val) => {
          expect(val).toEqual({ success: true });
        },
        complete: () => {
          done();
        },
      });
    });
  });
});

