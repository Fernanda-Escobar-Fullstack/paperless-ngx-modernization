import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Put,
  Query,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { UpsertIndexedDocumentUseCase } from '../../application/use-cases/upsert-indexed-document.use-case';
import { DeleteIndexedDocumentUseCase } from '../../application/use-cases/delete-indexed-document.use-case';
import { GetIndexedDocumentUseCase } from '../../application/use-cases/get-indexed-document.use-case';
import { IndexDocumentDto } from '../../application/dto/index-document.dto';
import { DeleteDocumentQueryDto } from '../../application/dto/delete-document-query.dto';
import { IndexedDocument } from '../../domain/entities/indexed-document.entity';

@ApiTags('Index Management')
@ApiBearerAuth('bearerAuth')
@Controller('v1/search/index/documents')
@UsePipes(
  new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: false,
  }),
)
export class IndexManagementController {
  constructor(
    private readonly upsertUseCase: UpsertIndexedDocumentUseCase,
    private readonly deleteUseCase: DeleteIndexedDocumentUseCase,
    private readonly getUseCase: GetIndexedDocumentUseCase,
  ) {}

  @Put(':documentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'upsertIndexedDocument',
    summary: 'Create or update a document in the search index',
    description:
      'Internal service-to-service operation. Idempotently creates or updates the indexed document representation with optimistic concurrency version check.',
  })
  @ApiNoContentResponse({ description: 'Index updated successfully.' })
  @ApiConflictResponse({
    description: 'Version conflict or lower sourceVersion than indexed document.',
  })
  async upsertDocument(
    @Param('documentId', ParseIntPipe) documentId: number,
    @Body() dto: IndexDocumentDto,
  ): Promise<void> {
    await this.upsertUseCase.execute(documentId, dto);
  }

  @Delete(':documentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'deleteIndexedDocument',
    summary: 'Delete a document from the search index using a versioned tombstone',
    description:
      'Internal service-to-service operation. Stores a tombstone so older delayed updates cannot resurrect the document.',
  })
  @ApiNoContentResponse({
    description: 'Tombstone stored; document is no longer searchable.',
  })
  @ApiConflictResponse({
    description: 'Incoming sourceVersion is lower than current index version.',
  })
  async deleteDocument(
    @Param('documentId', ParseIntPipe) documentId: number,
    @Query() query: DeleteDocumentQueryDto,
  ): Promise<void> {
    await this.deleteUseCase.execute(documentId, query.sourceVersion);
  }

  @Get(':documentId')
  @ApiOperation({
    operationId: 'getIndexedDocument',
    summary: 'Get indexed document metadata by ID',
    description: 'Internal service operation to inspect indexed state.',
  })
  @ApiOkResponse({
    description: 'Indexed document details.',
  })
  @ApiNotFoundResponse({
    description: 'Document not found in index or is tombstoned.',
  })
  async getDocument(
    @Param('documentId', ParseIntPipe) documentId: number,
  ): Promise<IndexedDocument> {
    return this.getUseCase.execute(documentId);
  }
}

