import { Request, Response } from 'express';
import { CorrelationIdMiddleware } from './correlation-id.middleware';
import { CorrelationContextService } from '../../infrastructure/logging/correlation-context.service';

describe('CorrelationIdMiddleware (US-11.6)', () => {
  let middleware: CorrelationIdMiddleware;
  let contextService: CorrelationContextService;
  let mockRequest: Partial<Request & { correlationId?: string }>;
  let mockResponse: Partial<Response>;
  let nextFunction: jest.Mock;

  beforeEach(() => {
    contextService = new CorrelationContextService();
    middleware = new CorrelationIdMiddleware(contextService);

    mockRequest = {
      headers: {},
    };

    mockResponse = {
      setHeader: jest.fn(),
    };

    nextFunction = jest.fn();
  });

  it('accepts and preserves valid incoming X-Correlation-ID header', () => {
    const customId = 'corr-client-abc-12345';
    mockRequest.headers = { 'x-correlation-id': customId };

    middleware.use(
      mockRequest as Request,
      mockResponse as Response,
      nextFunction,
    );

    expect(mockRequest.correlationId).toBe(customId);
    expect(mockResponse.setHeader).toHaveBeenCalledWith(
      'X-Correlation-ID',
      customId,
    );
    expect(nextFunction).toHaveBeenCalled();
  });

  it('accepts valid incoming X-Request-ID when X-Correlation-ID is absent', () => {
    const requestId = 'req-trace-999-888';
    mockRequest.headers = { 'x-request-id': requestId };

    middleware.use(
      mockRequest as Request,
      mockResponse as Response,
      nextFunction,
    );

    expect(mockRequest.correlationId).toBe(requestId);
    expect(mockResponse.setHeader).toHaveBeenCalledWith(
      'X-Correlation-ID',
      requestId,
    );
    expect(nextFunction).toHaveBeenCalled();
  });

  it('generates a conformant corr-... ID if header is completely absent', () => {
    mockRequest.headers = {};

    middleware.use(
      mockRequest as Request,
      mockResponse as Response,
      nextFunction,
    );

    expect(mockRequest.correlationId).toBeDefined();
    expect(mockRequest.correlationId).toMatch(/^corr-[0-9a-f-]{36}$/);
    expect(mockResponse.setHeader).toHaveBeenCalledWith(
      'X-Correlation-ID',
      mockRequest.correlationId,
    );
    expect(nextFunction).toHaveBeenCalled();
  });

  it('replaces invalid/too short correlation IDs with a valid generated one', () => {
    // Less than 8 characters per convention
    mockRequest.headers = { 'x-correlation-id': 'short' };

    middleware.use(
      mockRequest as Request,
      mockResponse as Response,
      nextFunction,
    );

    expect(mockRequest.correlationId).not.toBe('short');
    expect(mockRequest.correlationId).toMatch(/^corr-[0-9a-f-]{36}$/);
  });

  it('propagates the correlation ID into CorrelationContextService during execution', () => {
    const targetId = 'corr-propagation-test-123';
    mockRequest.headers = { 'x-correlation-id': targetId };

    let capturedInScope: string | undefined;

    nextFunction.mockImplementation(() => {
      capturedInScope = contextService.getCorrelationId();
    });

    middleware.use(
      mockRequest as Request,
      mockResponse as Response,
      nextFunction,
    );

    expect(capturedInScope).toBe(targetId);
  });
});

