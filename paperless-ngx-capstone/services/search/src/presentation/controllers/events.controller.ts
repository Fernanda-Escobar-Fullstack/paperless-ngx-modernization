import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Query,
  UseFilters,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import {
  ApiBody,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CloudEventDto } from '../../application/dto/cloud-event.dto';
import {
  ProcessDocumentEventUseCase,
  ProcessEventResult,
} from '../../application/use-cases/process-document-event.use-case';
import {
  EVENT_BUS_PORT,
  EventBusPort,
} from '../../application/interfaces/event-bus.port';
import { ProblemDetailsExceptionFilter } from '../filters/problem-details-exception.filter';
import {
  CloudEvent,
  CloudEventTypes,
} from '../../domain/events/cloud-event.entity';

@ApiTags('Events')
@Controller('v1/search/events')
@UseFilters(ProblemDetailsExceptionFilter)
@UsePipes(
  new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: false,
  }),
)
export class EventsController {
  constructor(
    private readonly processDocumentEventUseCase: ProcessDocumentEventUseCase,
    @Inject(EVENT_BUS_PORT)
    private readonly eventBus: EventBusPort,
  ) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Process incoming CloudEvents 1.0 document processing event',
    description:
      'Synchronously processes a CNCF CloudEvent 1.0 payload (e.g. OCR job completion, document upsert, document delete) and updates the search index accordingly.',
  })
  @ApiBody({ type: CloudEventDto })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Event processed or acknowledged idempotently',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Malformed CloudEvent or invalid payload data',
  })
  async processEvent(
    @Body() cloudEventDto: CloudEventDto,
  ): Promise<ProcessEventResult> {
    return this.processDocumentEventUseCase.execute(
      cloudEventDto as unknown as CloudEvent,
    );
  }

  @Post('publish')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Publish a CloudEvent 1.0 to the Redis Stream event backbone',
    description:
      'Publishes an inter-service CloudEvent into the appropriate Redis Stream (e.g. paperless.search.events or paperless.ocr.jobs) for asynchronous consumer group processing.',
  })
  @ApiQuery({
    name: 'stream',
    required: false,
    example: 'paperless.search.events',
    description: 'Target Redis Stream name',
  })
  @ApiBody({ type: CloudEventDto })
  @ApiResponse({
    status: HttpStatus.ACCEPTED,
    description: 'Event published to message broker successfully',
  })
  async publishEvent(
    @Body() cloudEventDto: CloudEventDto,
    @Query('stream') stream?: string,
  ): Promise<{ messageId: string; stream: string }> {
    const targetStream =
      stream ||
      (cloudEventDto.type?.includes('ocr') ||
      cloudEventDto.type === CloudEventTypes.OCR_JOB_COMPLETED
        ? 'paperless.ocr.jobs'
        : 'paperless.search.events');

    const messageId = await this.eventBus.publish(
      targetStream,
      cloudEventDto as unknown as CloudEvent,
    );

    return {
      messageId,
      stream: targetStream,
    };
  }
}
