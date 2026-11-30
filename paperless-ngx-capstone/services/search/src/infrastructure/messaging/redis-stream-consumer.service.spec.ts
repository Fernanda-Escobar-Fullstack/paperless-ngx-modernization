import { RedisStreamConsumerService } from './redis-stream-consumer.service';
import { ProcessDocumentEventUseCase } from '../../application/use-cases/process-document-event.use-case';

describe('RedisStreamConsumerService', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('retries the consumer after Redis is temporarily unavailable', async () => {
    jest.useFakeTimers();

    const service = new RedisStreamConsumerService(
      {} as ProcessDocumentEventUseCase,
    );
    const internals = service as unknown as {
      isRunning: boolean;
      startConsumer: jest.Mock<Promise<void>, []>;
      runConsumerSupervisor: () => Promise<void>;
    };
    internals.isRunning = true;
    internals.startConsumer = jest
      .fn<Promise<void>, []>()
      .mockRejectedValueOnce(new Error('Redis is unavailable'))
      .mockImplementationOnce(async () => {
        internals.isRunning = false;
      });

    const supervisor = internals.runConsumerSupervisor();
    await jest.advanceTimersByTimeAsync(1000);
    await supervisor;

    expect(internals.startConsumer).toHaveBeenCalledTimes(2);
  });
});
