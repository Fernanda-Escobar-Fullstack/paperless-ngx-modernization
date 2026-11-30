import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import Redis from 'ioredis';
import { ProcessDocumentEventUseCase } from '../../application/use-cases/process-document-event.use-case';
import { loadEnvironmentConfig } from '../config/environment.config';
import { CloudEvent } from '../../domain/events/cloud-event.entity';

@Injectable()
export class RedisStreamConsumerService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(RedisStreamConsumerService.name);
  private client: Redis | null = null;
  private isRunning = false;
  private consumerLoopPromise: Promise<void> | null = null;
  private readonly config = loadEnvironmentConfig();
  private readonly retryTracker = new Map<string, number>();
  private lastPendingCheck = 0;

  constructor(
    private readonly processDocumentEventUseCase: ProcessDocumentEventUseCase,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    this.isRunning = true;
    this.consumerLoopPromise = this.runConsumerSupervisor();
  }

  async onApplicationShutdown(): Promise<void> {
    this.isRunning = false;
    this.disconnectClient();
    if (this.consumerLoopPromise) {
      await Promise.race([
        this.consumerLoopPromise,
        new Promise((resolve) => setTimeout(resolve, 1000)),
      ]);
    }
    this.logger.log('Redis stream consumer shut down cleanly.');
  }

  private async runConsumerSupervisor(): Promise<void> {
    let retryDelayMs = 1000;
    const maximumRetryDelayMs = 30_000;

    while (this.isRunning) {
      try {
        await this.startConsumer();
        if (this.isRunning) {
          throw new Error('Redis stream consumer stopped unexpectedly.');
        }
      } catch (error) {
        if (!this.isRunning) break;
        const failureType = error instanceof Error ? error.name : 'UnknownError';
        this.logger.warn(
          `Redis stream consumer unavailable (${failureType}); retrying in ${retryDelayMs} ms.`,
        );
      } finally {
        this.disconnectClient();
      }

      if (!this.isRunning) break;
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      retryDelayMs = Math.min(retryDelayMs * 2, maximumRetryDelayMs);
    }
  }

  private disconnectClient(): void {
    const client = this.client;
    this.client = null;
    if (!client) return;
    try {
      client.disconnect();
    } catch {
      // The connection may already be closed by Redis or the shutdown hook.
    }
  }

  private async startConsumer(): Promise<void> {
    const {
      redisUrl,
      redisStreamSearch,
      redisStreamOcr,
      redisConsumerGroup,
      redisConsumerName,
    } = this.config;

    try {
      this.client = new Redis(redisUrl, {
        maxRetriesPerRequest: 1,
        connectTimeout: 2000,
        enableOfflineQueue: false,
        lazyConnect: true,
        retryStrategy: (times) => {
          if (!this.isRunning || times > 2) {
            return null;
          }
          return Math.min(times * 500, 2000);
        },
      });

      this.client.on('error', (err) => {
        this.logger.debug(`Consumer Redis client notice (${err.name}).`);
      });

      // Test connectivity
      await Promise.race([
        this.client.connect(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Connection timeout')), 1500),
        ),
      ]);

      // Initialize consumer groups with MKSTREAM
      for (const stream of [redisStreamSearch, redisStreamOcr]) {
        // Search's ACL can publish the initial snapshot before Search starts.
        // A new Search group must replay that durable stream from its beginning.
        const initialMessageId = stream === redisStreamSearch ? '0' : '$';
        try {
          await this.client.xgroup(
            'CREATE',
            stream,
            redisConsumerGroup,
            initialMessageId,
            'MKSTREAM',
          );
          this.logger.log(
            `Initialized consumer group '${redisConsumerGroup}' on stream '${stream}'`,
          );
        } catch (err) {
          const message = (err as Error).message || '';
          if (message.includes('BUSYGROUP')) {
            // Group already exists, perfectly normal
            this.logger.debug(
              `Consumer group '${redisConsumerGroup}' already exists on '${stream}'`,
            );
          } else {
            throw new Error(`Could not initialize Redis consumer group (${stream}).`);
          }
        }
      }

      this.logger.log(
        `Redis Stream Consumer active [Group: ${redisConsumerGroup}, Consumer: ${redisConsumerName}]`,
      );

      // Main polling loop
      while (this.isRunning && this.client && this.client.status === 'ready') {
        try {
          // Check and reprocess pending/unacknowledged entries (supports retries & DLQ routing)
          await this.processPendingMessages(
            [redisStreamSearch, redisStreamOcr],
            redisConsumerGroup,
            redisConsumerName,
          );

          // XREADGROUP GROUP <group> <consumer> BLOCK 2000 COUNT 10 STREAMS <s1> <s2> > >
          const streamsResponse = (await this.client.call(
            'XREADGROUP',
            'GROUP',
            redisConsumerGroup,
            redisConsumerName,
            'BLOCK',
            '2000',
            'COUNT',
            '10',
            'STREAMS',
            redisStreamSearch,
            redisStreamOcr,
            '>',
            '>',
          )) as [string, [string, string[]][]][] | null;

          if (!Array.isArray(streamsResponse)) {
            continue;
          }

          for (const item of streamsResponse) {
            if (!Array.isArray(item) || item.length < 2) continue;
            const streamName = String(item[0]);
            const entries = item[1];
            if (!Array.isArray(entries)) continue;

            for (const entry of entries) {
              if (!Array.isArray(entry) || entry.length < 2) continue;
              const messageId = String(entry[0]);
              const fieldList = Array.isArray(entry[1]) ? entry[1] : [];
              await this.processStreamMessage(
                streamName,
                messageId,
                fieldList,
                redisConsumerGroup,
              );
            }
          }
        } catch (pollErr) {
          if (!this.isRunning) break;
          if (!this.client || this.client.status !== 'ready') {
            this.logger.warn(
              `Redis client disconnected or not ready. Exiting consumer loop.`,
            );
            break;
          }
          this.logger.debug(
            `Consumer poll cycle interrupted (${pollErr instanceof Error ? pollErr.name : 'UnknownError'}).`,
          );
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      }
      if (this.isRunning) {
        throw new Error('Redis stream consumer connection ended unexpectedly.');
      }
    } catch (connErr) {
      const failureType =
        connErr instanceof Error ? connErr.name : 'UnknownError';
      this.logger.debug(
        `Redis consumer startup attempt failed (${failureType}).`,
      );
      throw connErr;
    }
  }

  private async processStreamMessage(
    stream: string,
    messageId: string,
    fieldList: string[],
    group: string,
  ): Promise<void> {
    try {
      const payloadString = this.extractPayloadString(fieldList);
      if (!payloadString) {
        this.logger.warn(
          `Empty or unrecognized fields in stream message ${messageId} on ${stream}`,
        );
        if (this.client && this.client.status === 'ready') {
          await this.client.xack(stream, group, messageId);
        }
        return;
      }

      let event: CloudEvent;
      try {
        event = JSON.parse(payloadString) as CloudEvent;
      } catch (parseErr) {
        this.logger.error(
          `Malformed JSON payload in stream message ${messageId} on ${stream}: ${(parseErr as Error).message}`,
        );
        if (this.client && this.client.status === 'ready') {
          await this.client.xack(stream, group, messageId);
        }
        return;
      }

      const currentRetries = this.retryTracker.get(messageId) || 0;

      const result =
        await this.processDocumentEventUseCase.processWithRetry(
          event,
          stream,
          group,
          currentRetries,
          this.config.redisMaxRetries,
        );

      if (result.success || result.routedToDlq || !result.processed) {
        // Acknowledge message in Redis stream
        if (this.client && this.client.status === 'ready') {
          await this.client.xack(stream, group, messageId);
        }
        this.retryTracker.delete(messageId);
      }
    } catch (err) {
      const currentRetries = (this.retryTracker.get(messageId) || 0) + 1;
      this.retryTracker.set(messageId, currentRetries);
      this.logger.error(
        `Error processing stream message ${messageId} on ${stream} (attempt ${currentRetries}): ${(err as Error).message}`,
      );
    }
  }

  private async processPendingMessages(
    streams: string[],
    group: string,
    consumer: string,
  ): Promise<void> {
    const now = Date.now();
    if (now - this.lastPendingCheck < 2000) {
      return;
    }
    this.lastPendingCheck = now;

    if (!this.client || this.client.status !== 'ready') {
      return;
    }

    for (const stream of streams) {
      try {
        // Attempt XAUTOCLAIM for messages that have been idle for >= 1000ms
        const claimResult = (await this.client.call(
          'XAUTOCLAIM',
          stream,
          group,
          consumer,
          '1000',
          '0-0',
          'COUNT',
          '10',
        )) as [string, [string, string[]][], string[]?] | null;

        if (Array.isArray(claimResult) && Array.isArray(claimResult[1])) {
          const entries = claimResult[1];
          for (const entry of entries) {
            if (!Array.isArray(entry) || entry.length < 2) continue;
            const messageId = String(entry[0]);
            const fieldList = Array.isArray(entry[1]) ? entry[1] : [];
            await this.processStreamMessage(stream, messageId, fieldList, group);
          }
        }
      } catch {
        // Fallback to XREADGROUP with ID '0' for pending entries already assigned to this consumer
        try {
          const pendingResult = (await this.client.call(
            'XREADGROUP',
            'GROUP',
            group,
            consumer,
            'COUNT',
            '10',
            'STREAMS',
            stream,
            '0',
          )) as [string, [string, string[]][]][] | null;

          if (Array.isArray(pendingResult)) {
            for (const item of pendingResult) {
              if (!Array.isArray(item) || item.length < 2) continue;
              const entries = item[1];
              if (!Array.isArray(entries)) continue;
              for (const entry of entries) {
                if (!Array.isArray(entry) || entry.length < 2) continue;
                const messageId = String(entry[0]);
                const fieldList = Array.isArray(entry[1]) ? entry[1] : [];
                await this.processStreamMessage(
                  stream,
                  messageId,
                  fieldList,
                  group,
                );
              }
            }
          }
        } catch (fallbackErr) {
          this.logger.debug(
            `Pending recovery notice for stream ${stream}: ${(fallbackErr as Error).message}`,
          );
        }
      }
    }
  }

  private extractPayloadString(fields: string[]): string | null {
    // Redis streams fields arrive as [key1, val1, key2, val2, ...]
    for (let i = 0; i < fields.length; i += 2) {
      const key = fields[i];
      const val = fields[i + 1];
      if (['payload', 'event', 'data', 'cloudevent'].includes(key.toLowerCase())) {
        return val;
      }
    }
    // If not found by key, inspect if the first value or entire list is JSON
    if (fields.length >= 2 && fields[1].startsWith('{')) {
      return fields[1];
    }
    return null;
  }
}
