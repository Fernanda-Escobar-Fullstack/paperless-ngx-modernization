import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import {
  ProcessDocumentEventUseCase,
  ProcessEventResult,
} from './process-document-event.use-case';
import { EVENT_BUS_PORT, EventBusPort } from '../interfaces/event-bus.port';
import { UpsertIndexedDocumentUseCase } from './upsert-indexed-document.use-case';
import { DeleteIndexedDocumentUseCase } from './delete-indexed-document.use-case';
import { GetIndexedDocumentUseCase } from './get-indexed-document.use-case';
import {
  CloudEvent,
  CloudEventTypes,
  DeadLetterQueuePayload,
} from '../../domain/events/cloud-event.entity';

describe('ProcessDocumentEventUseCase', () => {
  let useCase: ProcessDocumentEventUseCase;
  let mockEventBus: jest.Mocked<EventBusPort>;
  let mockUpsertUseCase: { execute: jest.Mock };
  let mockDeleteUseCase: { execute: jest.Mock };
  let mockGetUseCase: { execute: jest.Mock };

  beforeEach(async () => {
    mockEventBus = {
      publish: jest.fn().mockResolvedValue('msg-123'),
      publishDlq: jest.fn().mockResolvedValue('dlq-123'),
      isIdempotent: jest.fn().mockResolvedValue(false),
      markProcessed: jest.fn().mockResolvedValue(undefined),
    };

    mockUpsertUseCase = {
      execute: jest.fn().mockResolvedValue(undefined),
    };

    mockDeleteUseCase = {
      execute: jest.fn().mockResolvedValue(undefined),
    };

    mockGetUseCase = {
      execute: jest.fn().mockResolvedValue(null),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProcessDocumentEventUseCase,
        {
          provide: EVENT_BUS_PORT,
          useValue: mockEventBus,
        },
        {
          provide: UpsertIndexedDocumentUseCase,
          useValue: mockUpsertUseCase,
        },
        {
          provide: DeleteIndexedDocumentUseCase,
          useValue: mockDeleteUseCase,
        },
        {
          provide: GetIndexedDocumentUseCase,
          useValue: mockGetUseCase,
        },
      ],
    }).compile();

    useCase = module.get<ProcessDocumentEventUseCase>(
      ProcessDocumentEventUseCase,
    );
  });

  describe('Validation & Idempotency', () => {
    it('throws BadRequestException if specversion is not 1.0', async () => {
      const invalidEvent = {
        specversion: '0.3',
        type: CloudEventTypes.OCR_JOB_COMPLETED,
        source: '/test',
        id: 'evt-1',
        time: new Date().toISOString(),
        data: {},
      } as unknown as CloudEvent;

      await expect(useCase.execute(invalidEvent)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('throws BadRequestException if required CloudEvent fields are missing', async () => {
      const missingFields = {
        specversion: '1.0',
        data: {},
      } as unknown as CloudEvent;

      await expect(useCase.execute(missingFields)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('skips duplicate event if already marked as idempotent', async () => {
      mockEventBus.isIdempotent.mockResolvedValueOnce(true);

      const event: CloudEvent = {
        specversion: '1.0',
        type: CloudEventTypes.OCR_JOB_COMPLETED,
        source: '/services/ocr',
        id: 'evt-duplicate-1',
        time: new Date().toISOString(),
        data: {
          job_id: 'job-1',
          document_id: 100,
          status: 'SUCCESS',
          extracted_text: 'sample text',
        },
      };

      const result: ProcessEventResult = await useCase.execute(event);

      expect(result.processed).toBe(false);
      expect(result.reason).toBe('DUPLICATE_EVENT');
      expect(mockUpsertUseCase.execute).not.toHaveBeenCalled();
      expect(mockEventBus.markProcessed).not.toHaveBeenCalled();
    });
  });

  describe('OCR Job Completed Events', () => {
    const ocrEvent: CloudEvent = {
      specversion: '1.0',
      type: CloudEventTypes.OCR_JOB_COMPLETED,
      source: '/services/ocr',
      id: 'evt-ocr-001',
      time: '2026-10-12T19:50:18Z',
      data: {
        job_id: 'job-ocr-4821',
        document_id: 4821,
        status: 'SUCCESS',
        archive_file_path: '/media/archive/2026/10/invoice_4821.pdf',
        extracted_text: 'FACTURA COMERCIAL Nº 004821 TOTAL $1,450.00',
        page_count: 3,
        processing_time_ms: 12500,
        sha256_checksum: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        engine_metadata: { engine: 'ocrmypdf', tesseract_version: '5.3.0' },
      },
    };

    it('acknowledges OCR completion without indexing non-canonical OCR snapshots', async () => {
      const result = await useCase.execute(ocrEvent);

      expect(result.processed).toBe(false);
      expect(result.reason).toBe('CANONICAL_SYNC_OWNS_INDEX');
      expect(mockGetUseCase.execute).not.toHaveBeenCalled();
      expect(mockUpsertUseCase.execute).not.toHaveBeenCalled();
      expect(mockEventBus.markProcessed).toHaveBeenCalled();
    });

    it('ignores OCR completed event when status is FAILED', async () => {
      const failedOcrEvent: CloudEvent = {
        ...ocrEvent,
        id: 'evt-ocr-failed',
        data: {
          ...ocrEvent.data,
          status: 'FAILED',
        },
      };

      const result = await useCase.execute(failedOcrEvent);

      expect(result.processed).toBe(false);
      expect(mockUpsertUseCase.execute).not.toHaveBeenCalled();
    });
  });

  describe('Document Upserted Events', () => {
    it('indexes new document from document.upserted.v1 event', async () => {
      const upsertEvent: CloudEvent = {
        specversion: '1.0',
        type: CloudEventTypes.DOCUMENT_UPSERTED,
        source: '/services/monolith/documents',
        id: 'evt-upsert-01',
        time: '2026-10-12T19:50:20Z',
        data: {
          document_id: 601,
          title: 'Contrato de Servicios Cloud',
          content: 'Acuerdo legal de servicios de computacion en la nube.',
          correspondent_id: 12,
          document_type_id: 4,
          tags: [5, 8],
          owner_id: 3,
          permissions: {
            view_users: [3, 9],
            view_groups: [1],
          },
          sourceVersion: 1,
        },
      };

      const result = await useCase.execute(upsertEvent);

      expect(result.processed).toBe(true);
      expect(mockUpsertUseCase.execute).toHaveBeenCalledWith(
        601,
        expect.objectContaining({
          title: 'Contrato de Servicios Cloud',
          content: 'Acuerdo legal de servicios de computacion en la nube.',
          sourceVersion: 1,
          permissions: {
            viewUserIds: ['3', '9'],
            viewGroupIds: ['1'],
          },
          correspondentId: 12,
          documentTypeId: 4,
          tagIds: [5, 8],
        }),
      );
      expect(mockEventBus.markProcessed).toHaveBeenCalled();
    });
  });

  describe('Document Deleted Events', () => {
    it('removes document from index on document.deleted.v1 event', async () => {
      const deleteEvent: CloudEvent = {
        specversion: '1.0',
        type: CloudEventTypes.DOCUMENT_DELETED,
        source: '/services/monolith/documents',
        id: 'evt-del-01',
        time: '2026-10-12T19:55:00Z',
        data: {
          document_id: 601,
          sourceVersion: 2,
        },
      };

      const result = await useCase.execute(deleteEvent);

      expect(result.processed).toBe(true);
      expect(mockDeleteUseCase.execute).toHaveBeenCalledWith(601, 2);
      expect(mockEventBus.markProcessed).toHaveBeenCalled();
    });
  });

  describe('Retries & Dead-Letter Queue (DLQ)', () => {
    const errorEvent: CloudEvent = {
      specversion: '1.0',
      type: CloudEventTypes.DOCUMENT_UPSERTED,
      source: '/services/monolith',
      id: 'evt-err-01',
      time: new Date().toISOString(),
      data: {
        document_id: 999,
        title: 'Error Doc',
        content: 'Content',
        permissions: { view_users: [], view_groups: [] },
      },
    };

    it('rethrows error when retries are below maxRetries', async () => {
      mockUpsertUseCase.execute.mockRejectedValueOnce(
        new Error('Database unavailable'),
      );

      await expect(
        useCase.processWithRetry(
          errorEvent,
          'paperless.search.events',
          'search-indexers',
          0,
          3,
        ),
      ).rejects.toThrow('Database unavailable');

      expect(mockEventBus.publishDlq).not.toHaveBeenCalled();
    });

    it('routes to DLQ when maxRetries threshold is reached', async () => {
      mockUpsertUseCase.execute.mockRejectedValueOnce(
        new Error('Fatal indexing error'),
      );

      const result = await useCase.processWithRetry(
        errorEvent,
        'paperless.search.events',
        'search-indexers',
        2, // 3rd attempt (currentRetry=2, 0-indexed)
        3,
      );

      expect(result.success).toBe(false);
      expect(result.routedToDlq).toBe(true);
      expect(mockEventBus.publishDlq).toHaveBeenCalledWith(
        expect.objectContaining({
          originalEvent: errorEvent,
          stream: 'paperless.search.events',
          consumerGroup: 'search-indexers',
          errorMessage: 'Fatal indexing error',
          retryCount: 3,
        } as DeadLetterQueuePayload),
      );
    });
  });
});
