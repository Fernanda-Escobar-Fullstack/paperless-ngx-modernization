import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import Redis from 'ioredis';
import {
  CloudEvent,
  CloudEventTypes,
  DeadLetterQueuePayload,
} from '../../domain/events/cloud-event.entity';
import { EventBusPort } from '../../application/interfaces/event-bus.port';
import { loadEnvironmentConfig } from '../config/environment.config';
import { CorrelationContextService } from '../logging/correlation-context.service';

@Injectable()
export class RedisEventBusAdapter
  implements EventBusPort, OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(RedisEventBusAdapter.name);
  private client: Redis | null = null;
  private readonly inMemoryProcessedKeys = new Map<string, number>();
  private readonly inMemoryStreams = new Map<string, CloudEvent[]>();
  private readonly inMemoryDlq: DeadLetterQueuePayload[] = [];
  private readonly config = loadEnvironmentConfig();

  constructor(
    @Optional()
    private readonly correlationContext?: CorrelationContextService,
  ) {}

  async onModuleInit(): Promise<void> {
    const redisUrl = this.config.redisUrl;

    try {
      this.client = new Redis(redisUrl, {
        maxRetriesPerRequest: 1,
        connectTimeout: 2000,
        enableOfflineQueue: false,
        lazyConnect: true,
        retryStrategy: (times) => {
          if (times > 2) {
            return null; // Stop retrying after 2 attempts
          }
          return Math.min(times * 500, 2000);
        },
      });

      this.client.on('ready', () => {
        this.logger.log(`Connected to Redis broker at ${redisUrl}`);
      });

      this.client.on('error', (err) => {
        this.logger.debug(`Redis broker connection notice: ${err.message}`);
      });

      await Promise.race([
        this.client.connect(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Redis connection timeout')), 1500),
        ),
      ]);
    } catch (err) {
      this.logger.warn(
        `Redis broker unavailable at ${redisUrl} (${(err as Error).message}). Operating in resilient in-memory mode.`,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client) {
      try {
        this.client.disconnect();
      } catch {
        // ignore
      }
      this.client = null;
    }
  }

  async publish<T = Record<string, unknown>>(
    stream: string,
    event: CloudEvent<T>,
  ): Promise<string> {
    if (!event.traceparent && this.correlationContext) {
      event.traceparent =
        this.correlationContext.getTraceparent() ||
        this.correlationContext.getCorrelationId();
    }

    if (this.client && this.client.status === 'ready') {
      try {
        const messageId = await this.client.xadd(
          stream,
          '*',
          'payload',
          JSON.stringify(event),
        );
        return messageId as string;
      } catch (err) {
        this.logger.warn(
          `Failed to publish event to Redis stream ${stream}: ${(err as Error).message}. Falling back to in-memory stream.`,
        );
      }
    }

    // In-memory fallback
    if (!this.inMemoryStreams.has(stream)) {
      this.inMemoryStreams.set(stream, []);
    }
    this.inMemoryStreams.get(stream)!.push(event as unknown as CloudEvent);
    return `mem-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
  }

  async publishDlq(payload: DeadLetterQueuePayload): Promise<string> {
    const dlqEvent: CloudEvent<DeadLetterQueuePayload> = {
      specversion: '1.0',
      type: CloudEventTypes.DEAD_LETTER,
      source: '/services/search/worker',
      id: `dlq_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
      time: new Date().toISOString(),
      datacontenttype: 'application/json',
      traceparent:
        payload.correlationId ||
        this.correlationContext?.getTraceparent() ||
        this.correlationContext?.getCorrelationId(),
      data: payload,
    };

    if (this.client && this.client.status === 'ready') {
      try {
        const messageId = await this.client.xadd(
          this.config.redisStreamDlq,
          '*',
          'payload',
          JSON.stringify(dlqEvent),
        );
        this.logger.error(
          `Dead-Letter event dispatched to ${this.config.redisStreamDlq} with ID ${messageId}`,
        );
        return messageId as string;
      } catch (err) {
        this.logger.warn(
          `Failed to dispatch DLQ to Redis: ${(err as Error).message}`,
        );
      }
    }

    this.inMemoryDlq.push(payload);
    return dlqEvent.id;
  }

  async isIdempotent(idempotencyKey: string): Promise<boolean> {
    // 1. In-memory fast path check
    const now = Date.now();
    const expiry = this.inMemoryProcessedKeys.get(idempotencyKey);
    if (expiry) {
      if (expiry > now) {
        return true;
      }
      this.inMemoryProcessedKeys.delete(idempotencyKey);
    }

    // 2. Distributed Redis check
    if (this.client && this.client.status === 'ready') {
      try {
        const exists = await this.client.exists(
          `search:idempotency:${idempotencyKey}`,
        );
        return exists === 1;
      } catch (err) {
        this.logger.warn(
          `Redis error checking idempotency: ${(err as Error).message}`,
        );
      }
    }

    return false;
  }

  async markProcessed(
    idempotencyKey: string,
    ttlSeconds = 86400,
  ): Promise<void> {
    // 1. Mark in memory
    const expiryTime = Date.now() + ttlSeconds * 1000;
    this.inMemoryProcessedKeys.set(idempotencyKey, expiryTime);

    // 2. Mark in distributed Redis
    if (this.client && this.client.status === 'ready') {
      try {
        await this.client.set(
          `search:idempotency:${idempotencyKey}`,
          '1',
          'EX',
          ttlSeconds,
        );
      } catch (err) {
        this.logger.warn(
          `Redis error marking idempotency: ${(err as Error).message}`,
        );
      }
    }
  }

  public getRedisClient(): Redis | null {
    return this.client;
  }

  public getInMemoryDlq(): DeadLetterQueuePayload[] {
    return [...this.inMemoryDlq];
  }

  public clearInMemoryState(): void {
    this.inMemoryProcessedKeys.clear();
    this.inMemoryStreams.clear();
    this.inMemoryDlq.length = 0;
  }
}
