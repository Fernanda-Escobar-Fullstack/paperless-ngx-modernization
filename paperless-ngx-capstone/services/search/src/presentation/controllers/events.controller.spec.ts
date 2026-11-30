import { Test, TestingModule } from '@nestjs/testing';
import { EventsController } from './events.controller';
import { ProcessDocumentEventUseCase } from '../../application/use-cases/process-document-event.use-case';
import { EVENT_BUS_PORT, EventBusPort } from '../../application/interfaces/event-bus.port';
import { CloudEventDto } from '../../application/dto/cloud-event.dto';
import { CloudEventTypes } from '../../domain/events/cloud-event.entity';

describe('EventsController', () => {
  let controller: EventsController;
  let mockProcessUseCase: { execute: jest.Mock };
  let mockEventBus: jest.Mocked<EventBusPort>;

  beforeEach(async () => {
    mockProcessUseCase = {
      execute: jest.fn().mockResolvedValue({
        success: true,
        processed: true,
        eventId: 'evt-101',
        eventType: CloudEventTypes.OCR_JOB_COMPLETED,
      }),
    };

    mockEventBus = {
      publish: jest.fn().mockResolvedValue('msg-stream-999'),
      publishDlq: jest.fn().mockResolvedValue('dlq-999'),
      isIdempotent: jest.fn().mockResolvedValue(false),
      markProcessed: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [EventsController],
      providers: [
        {
          provide: ProcessDocumentEventUseCase,
          useValue: mockProcessUseCase,
        },
        {
          provide: EVENT_BUS_PORT,
          useValue: mockEventBus,
        },
      ],
    }).compile();

    controller = module.get<EventsController>(EventsController);
  });

  it('processEvent forwards to ProcessDocumentEventUseCase', async () => {
    const dto: CloudEventDto = {
      specversion: '1.0',
      type: CloudEventTypes.OCR_JOB_COMPLETED,
      source: '/services/ocr',
      id: 'evt-101',
      time: '2026-10-12T19:50:18Z',
      data: {
        job_id: 'job-1',
        document_id: 10,
        status: 'SUCCESS',
        extracted_text: 'Text',
      },
    };

    const res = await controller.processEvent(dto);

    expect(res).toEqual({
      success: true,
      processed: true,
      eventId: 'evt-101',
      eventType: CloudEventTypes.OCR_JOB_COMPLETED,
    });
    expect(mockProcessUseCase.execute).toHaveBeenCalledWith(dto);
  });

  it('publishEvent publishes to inferred stream when stream query param is omitted', async () => {
    const dto: CloudEventDto = {
      specversion: '1.0',
      type: CloudEventTypes.OCR_JOB_COMPLETED,
      source: '/services/ocr',
      id: 'evt-ocr-pub',
      time: '2026-10-12T19:50:18Z',
      data: {
        document_id: 20,
      },
    };

    const res = await controller.publishEvent(dto);

    expect(res).toEqual({
      messageId: 'msg-stream-999',
      stream: 'paperless.ocr.jobs',
    });
    expect(mockEventBus.publish).toHaveBeenCalledWith(
      'paperless.ocr.jobs',
      dto,
    );
  });

  it('publishEvent publishes to custom stream when specified', async () => {
    const dto: CloudEventDto = {
      specversion: '1.0',
      type: CloudEventTypes.DOCUMENT_UPSERTED,
      source: '/services/monolith',
      id: 'evt-doc-pub',
      time: '2026-10-12T19:50:20Z',
      data: {
        document_id: 30,
      },
    };

    const res = await controller.publishEvent(dto, 'custom.search.stream');

    expect(res).toEqual({
      messageId: 'msg-stream-999',
      stream: 'custom.search.stream',
    });
    expect(mockEventBus.publish).toHaveBeenCalledWith(
      'custom.search.stream',
      dto,
    );
  });

  it('publishEvent routes to paperless.search.events when event type is not OCR', async () => {
    const dto: CloudEventDto = {
      specversion: '1.0',
      type: CloudEventTypes.DOCUMENT_UPSERTED,
      source: '/services/monolith',
      id: 'evt-doc-pub-2',
      time: '2026-10-12T19:50:20Z',
      data: {},
    };
    const res = await controller.publishEvent(dto);
    expect(res.stream).toBe('paperless.search.events');
  });

  it('publishEvent handles event without explicit type safely', async () => {
    const dto = {} as CloudEventDto;
    const res = await controller.publishEvent(dto);
    expect(res.stream).toBe('paperless.search.events');
  });
});
