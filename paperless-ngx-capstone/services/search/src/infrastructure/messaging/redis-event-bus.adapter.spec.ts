import { Test, TestingModule } from '@nestjs/testing';
import { RedisEventBusAdapter } from './redis-event-bus.adapter';
import { CloudEvent, DeadLetterQueuePayload } from '../../domain/events/cloud-event.entity';

describe('RedisEventBusAdapter (Resilient / In-Memory Mode)', () => {
  let adapter: RedisEventBusAdapter;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [RedisEventBusAdapter],
    }).compile();

    adapter = module.get<RedisEventBusAdapter>(RedisEventBusAdapter);
    // Don't call onModuleInit to keep it purely in memory for this unit test
    adapter.clearInMemoryState();
  });

  afterEach(async () => {
    await adapter.onModuleDestroy();
  });

  it('publishes event to in-memory stream when redis is unavailable', async () => {
    const event: CloudEvent = {
      specversion: '1.0',
      type: 'test.event',
      source: '/test',
      id: 'test-evt-1',
      time: new Date().toISOString(),
      data: { hello: 'world' },
    };

    const messageId = await adapter.publish('test.stream', event);
    expect(messageId).toMatch(/^mem-/);
  });

  it('manages idempotency keys in memory correctly', async () => {
    const key = 'idemp-key-123';

    expect(await adapter.isIdempotent(key)).toBe(false);

    await adapter.markProcessed(key, 60);

    expect(await adapter.isIdempotent(key)).toBe(true);
  });

  it('dispatches to DLQ in memory when redis is unavailable', async () => {
    const dlqPayload: DeadLetterQueuePayload = {
      originalEvent: { id: 'evt-bad' },
      stream: 'paperless.search.events',
      consumerGroup: 'search-indexers',
      errorMessage: 'Bad JSON',
      failedAt: new Date().toISOString(),
      retryCount: 3,
    };

    const dlqId = await adapter.publishDlq(dlqPayload);
    expect(dlqId).toBeDefined();

    const inMemoryDlq = adapter.getInMemoryDlq();
    expect(inMemoryDlq.length).toBe(1);
    expect(inMemoryDlq[0].errorMessage).toBe('Bad JSON');
  });
});
