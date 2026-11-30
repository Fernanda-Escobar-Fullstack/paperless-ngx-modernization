import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import * as crypto from 'crypto';
import {
  CloudEvent,
  CloudEventTypes,
  DocumentDeletedPayload,
  DocumentUpsertedPayload,
  OcrJobCompletedPayload,
} from '../../domain/events/cloud-event.entity';
import { EVENT_BUS_PORT, EventBusPort } from '../interfaces/event-bus.port';
import { UpsertIndexedDocumentUseCase } from './upsert-indexed-document.use-case';
import { DeleteIndexedDocumentUseCase } from './delete-indexed-document.use-case';
import { GetIndexedDocumentUseCase } from './get-indexed-document.use-case';
import { IndexDocumentDto } from '../dto/index-document.dto';
import { IndexedDocument } from '../../domain/entities/indexed-document.entity';
import { CorrelationContextService } from '../../infrastructure/logging/correlation-context.service';

export interface ProcessEventResult {
  success: boolean;
  processed: boolean;
  eventId: string;
  eventType: string;
  reason?: string;
  routedToDlq?: boolean;
}

@Injectable()
export class ProcessDocumentEventUseCase {
  private readonly logger = new Logger(ProcessDocumentEventUseCase.name);

  constructor(
    @Inject(EVENT_BUS_PORT)
    private readonly eventBus: EventBusPort,
    private readonly upsertIndexedDocumentUseCase: UpsertIndexedDocumentUseCase,
    private readonly deleteIndexedDocumentUseCase: DeleteIndexedDocumentUseCase,
    private readonly getIndexedDocumentUseCase: GetIndexedDocumentUseCase,
    @Optional()
    private readonly correlationContextService?: CorrelationContextService,
  ) {}

  public resolveCorrelationId(event: CloudEvent): string {
    const data = (event?.data || {}) as Record<string, unknown>;
    if (typeof data.correlationId === 'string' && data.correlationId.trim()) {
      return data.correlationId.trim();
    }
    if (typeof data.correlation_id === 'string' && data.correlation_id.trim()) {
      return data.correlation_id.trim();
    }
    if (typeof event?.traceparent === 'string' && event.traceparent.trim()) {
      return event.traceparent.trim();
    }
    if (typeof event?.id === 'string' && event.id.trim()) {
      return event.id.startsWith('corr-') ? event.id : `corr-${event.id}`;
    }
    return `corr-${crypto.randomUUID()}`;
  }

  public computeIdempotencyKey(event: CloudEvent): string {
    if (event.type === CloudEventTypes.OCR_JOB_COMPLETED) {
      const data = event.data as unknown as OcrJobCompletedPayload;
      if (data && data.document_id && data.sha256_checksum) {
        return crypto
          .createHash('sha256')
          .update(`${data.document_id}_${data.sha256_checksum}`)
          .digest('hex');
      }
    }

    if (event.id) {
      return event.id;
    }

    return crypto
      .createHash('sha256')
      .update(`${event.type}_${JSON.stringify(event.data || {})}`)
      .digest('hex');
  }

  async execute(event: CloudEvent): Promise<ProcessEventResult> {
    const correlationId = this.resolveCorrelationId(event);
    if (this.correlationContextService) {
      return this.correlationContextService.run(
        {
          correlationId,
          source: 'event',
          traceparent: event?.traceparent,
        },
        () => this.executeInternal(event),
      );
    }
    return this.executeInternal(event);
  }

  private async executeInternal(event: CloudEvent): Promise<ProcessEventResult> {
    if (!event || !event.specversion || event.specversion !== '1.0') {
      throw new BadRequestException(
        'Invalid CloudEvent: specversion must be "1.0"',
      );
    }

    if (!event.type || !event.source || !event.id) {
      throw new BadRequestException(
        'Invalid CloudEvent: missing required attributes (id, type, source)',
      );
    }

    const idempotencyKey = this.computeIdempotencyKey(event);

    const isDuplicate = await this.eventBus.isIdempotent(idempotencyKey);
    if (isDuplicate) {
      this.logger.log(
        `Duplicate event ${event.id} detected for key ${idempotencyKey}. Skipping duplicate indexing.`,
      );
      return {
        success: true,
        processed: false,
        eventId: event.id,
        eventType: event.type,
        reason: 'DUPLICATE_EVENT',
      };
    }

    let processed = true;
    let reason: string | undefined;

    switch (event.type) {
      case CloudEventTypes.OCR_JOB_COMPLETED: {
        const ocrResult = await this.handleOcrJobCompleted(
          event.data as unknown as OcrJobCompletedPayload,
        );
        processed = ocrResult.processed;
        reason = ocrResult.reason;
        break;
      }

      case CloudEventTypes.DOCUMENT_UPSERTED:
        await this.handleDocumentUpserted(
          event.data as unknown as DocumentUpsertedPayload,
        );
        break;

      case CloudEventTypes.DOCUMENT_DELETED:
        await this.handleDocumentDeleted(
          event.data as unknown as DocumentDeletedPayload,
        );
        break;

      default:
        throw new BadRequestException(
          `Unsupported or unhandled CloudEvent type: ${event.type}`,
        );
    }

    await this.eventBus.markProcessed(idempotencyKey);

    return {
      success: true,
      processed,
      eventId: event.id,
      eventType: event.type,
      reason,
    };
  }

  async processWithRetry(
    event: CloudEvent,
    stream: string,
    consumerGroup: string,
    currentRetry = 0,
    maxRetries = 3,
  ): Promise<ProcessEventResult> {
    try {
      return await this.execute(event);
    } catch (error) {
      const err = error as Error;
      this.logger.warn(
        `Failed processing event ${event?.id} (attempt ${currentRetry + 1}/${maxRetries}): ${err.message}`,
      );

      if (currentRetry + 1 >= maxRetries) {
        this.logger.error(
          `Routing poisoned event ${event?.id} to Dead-Letter Queue after ${maxRetries} failed retries.`,
        );
        await this.eventBus.publishDlq({
          originalEvent: event,
          stream,
          consumerGroup,
          errorMessage: err.message,
          errorStack: err.stack,
          failedAt: new Date().toISOString(),
          retryCount: currentRetry + 1,
          attemptCount: currentRetry + 1,
          correlationId: this.resolveCorrelationId(event),
        });

        return {
          success: false,
          processed: false,
          eventId: event?.id || 'unknown',
          eventType: event?.type || 'unknown',
          reason: `DLQ_ROUTED: ${err.message}`,
          routedToDlq: true,
        };
      }

      throw error;
    }
  }

  private async findExistingDocument(
    documentId: number,
  ): Promise<IndexedDocument | null> {
    try {
      return await this.getIndexedDocumentUseCase.execute(documentId);
    } catch (err) {
      if (err instanceof NotFoundException) {
        return null;
      }
      throw err;
    }
  }

  private async handleOcrJobCompleted(
    payload: OcrJobCompletedPayload,
  ): Promise<{ processed: boolean; reason?: string }> {
    if (!payload || !payload.document_id) {
      throw new BadRequestException(
        'Missing document_id in OCR job completed payload',
      );
    }

    const documentId = Number(payload.document_id);
    this.logger.log(
      `OCR event for document ${documentId} acknowledged; canonical document snapshots from the Search ACL own index versions and content.`,
    );
    return { processed: false, reason: 'CANONICAL_SYNC_OWNS_INDEX' };
  }

  private async handleDocumentUpserted(
    payload: DocumentUpsertedPayload,
  ): Promise<void> {
    if (!payload || !payload.document_id) {
      throw new BadRequestException(
        'Missing document_id in document upserted payload',
      );
    }

    const documentId = Number(payload.document_id);
    const existing = await this.findExistingDocument(documentId);

    if (!payload.permissions ||
        !Array.isArray(payload.permissions.view_users) ||
        !Array.isArray(payload.permissions.view_groups)) {
      throw new BadRequestException(
        'Document upsert event must include canonical view permissions from the Search ACL',
      );
    }

    const sourceVersion =
      payload.sourceVersion ??
      payload.source_version ??
      (existing ? existing.sourceVersion + 1 : 1);

    const viewUserIds = (payload.permissions?.view_users || []).map(String);
    const viewGroupIds = (payload.permissions?.view_groups || []).map(String);

    const content = payload.content ?? '';

    const indexDto: IndexDocumentDto = {
      sourceVersion,
      title: payload.title,
      content,
      updatedAt: payload.updated_at || new Date().toISOString(),
      permissions: {
        viewUserIds,
        viewGroupIds,
      },
      ownerId: payload.owner_id != null ? String(payload.owner_id) : undefined,
      correspondentId: payload.correspondent_id ?? undefined,
      documentTypeId: payload.document_type_id ?? undefined,
      tagIds: payload.tags,
      created: payload.created_at,
      metadata: payload.metadata,
    };

    await this.upsertIndexedDocumentUseCase.execute(documentId, indexDto);
  }

  private async handleDocumentDeleted(
    payload: DocumentDeletedPayload,
  ): Promise<void> {
    if (!payload || !payload.document_id) {
      throw new BadRequestException(
        'Missing document_id in document deleted payload',
      );
    }

    const documentId = Number(payload.document_id);
    const sourceVersion = payload.sourceVersion ?? payload.source_version ?? 1;

    await this.deleteIndexedDocumentUseCase.execute(documentId, sourceVersion);
  }
}
