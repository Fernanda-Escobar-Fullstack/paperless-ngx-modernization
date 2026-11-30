import {
  CloudEvent,
  DeadLetterQueuePayload,
} from '../../domain/events/cloud-event.entity';

export interface EventBusPort {
  publish<T = Record<string, unknown>>(
    stream: string,
    event: CloudEvent<T>,
  ): Promise<string>;
  publishDlq(payload: DeadLetterQueuePayload): Promise<string>;
  isIdempotent(idempotencyKey: string): Promise<boolean>;
  markProcessed(idempotencyKey: string, ttlSeconds?: number): Promise<void>;
}

export const EVENT_BUS_PORT = Symbol('EventBusPort');
