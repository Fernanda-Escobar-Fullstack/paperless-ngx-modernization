import { CorrelationContextService } from './correlation-context.service';

describe('CorrelationContextService (US-11.6)', () => {
  let service: CorrelationContextService;

  beforeEach(() => {
    service = new CorrelationContextService();
  });

  it('stores and retrieves correlation context within an async scope', async () => {
    expect(service.getCorrelationId()).toBeUndefined();
    expect(service.formatPrefix()).toBe('[no-correlation-id] ');

    await service.run(
      {
        correlationId: 'corr-test-scope-1234',
        source: 'http',
        traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
      },
      async () => {
        expect(service.getCorrelationId()).toBe('corr-test-scope-1234');
        expect(service.getTraceparent()).toBe(
          '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
        );
        expect(service.formatPrefix()).toBe('[corr-test-scope-1234] ');

        // Simulating nested async execution / event loop tick
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(service.getCorrelationId()).toBe('corr-test-scope-1234');
      },
    );

    // After async scope exits, context is cleared
    expect(service.getCorrelationId()).toBeUndefined();
  });

  it('isolates concurrent execution scopes correctly', async () => {
    const task1 = service.run({ correlationId: 'corr-worker-A' }, async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return service.getCorrelationId();
    });

    const task2 = service.run({ correlationId: 'corr-worker-B' }, async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return service.getCorrelationId();
    });

    const [res1, res2] = await Promise.all([task1, task2]);

    expect(res1).toBe('corr-worker-A');
    expect(res2).toBe('corr-worker-B');
  });
});

