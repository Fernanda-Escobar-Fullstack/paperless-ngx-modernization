import { StructuredLogger } from './structured-logger.service';
import { CorrelationContextService } from './correlation-context.service';

describe('StructuredLogger (US-11.6)', () => {
  let logger: StructuredLogger;
  let contextService: CorrelationContextService;
  let stdoutSpy: jest.SpyInstance;

  beforeEach(() => {
    contextService = new CorrelationContextService();
    logger = new StructuredLogger('TestContext', contextService);
    stdoutSpy = jest
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
  });

  afterEach(() => {
    stdoutSpy.mockRestore();
    delete process.env.NODE_ENV;
  });

  it('outputs JSON structured log in production environment with correlationId', () => {
    process.env.NODE_ENV = 'production';

    contextService.run({ correlationId: 'corr-prod-test-99' }, () => {
      logger.log('Payment indexing initiated', { amount: 150 });
    });

    expect(stdoutSpy).toHaveBeenCalled();
    const output = stdoutSpy.mock.calls[0][0];
    const parsed = JSON.parse(output);

    expect(parsed).toHaveProperty('timestamp');
    expect(parsed.level).toBe('INFO');
    expect(parsed.context).toBe('TestContext');
    expect(parsed.correlationId).toBe('corr-prod-test-99');
    expect(parsed.message).toBe('Payment indexing initiated');
  });

  it('outputs JSON structured log on error in production environment', () => {
    process.env.NODE_ENV = 'production';

    contextService.run({ correlationId: 'corr-err-trace' }, () => {
      logger.error('Database query timed out', 'Error: timeout at DB:10');
    });

    expect(stdoutSpy).toHaveBeenCalled();
    const output = stdoutSpy.mock.calls[0][0];
    const parsed = JSON.parse(output);

    expect(parsed.level).toBe('ERROR');
    expect(parsed.correlationId).toBe('corr-err-trace');
    expect(parsed.stack).toBe('Error: timeout at DB:10');
  });
});

