import {
  Controller,
  Get,
  Headers,
  Param,
  ParseIntPipe,
  Query,
  Req,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  SearchDocumentsUseCase,
  SearchUserContext,
} from '../../application/use-cases/search-documents.use-case';
import { GetSuggestionsUseCase } from '../../application/use-cases/get-suggestions.use-case';
import { GetSimilarDocumentsUseCase } from '../../application/use-cases/get-similar-documents.use-case';
import { SearchQueryDto } from '../../application/dto/search-query.dto';
import { SearchResponseDto } from '../../application/dto/search-response.dto';
import { SuggestQueryDto } from '../../application/dto/suggest-query.dto';
import { SuggestResponseDto } from '../../application/dto/suggest-response.dto';
import { SearchIdentityGuard } from '../guards/search-identity.guard';

@ApiTags('Search')
@Controller()
@UseGuards(SearchIdentityGuard)
@UsePipes(
  new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: false,
  }),
)
export class SearchController {
  constructor(
    private readonly searchDocumentsUseCase: SearchDocumentsUseCase,
    private readonly getSuggestionsUseCase: GetSuggestionsUseCase,
    private readonly getSimilarDocumentsUseCase: GetSimilarDocumentsUseCase,
  ) {}

  private extractUserContext(
    userId?: string,
  ): SearchUserContext | undefined {
    if (!userId) {
      return undefined;
    }
    return { userId };
  }

  // ==========================================
  // US-07 OpenAPI Contract Endpoints
  // ==========================================

  @Get('v1/search/documents')
  @ApiOperation({
    operationId: 'searchDocuments',
    summary: 'Search documents visible to the authenticated user',
    description:
      'Executes full-text queries against indexed document content and titles, supporting structured metadata filters and pagination as defined in US-07 contract.',
  })
  @ApiOkResponse({
    description: 'Search results after document-level authorization filtering.',
    type: SearchResponseDto,
  })
  @ApiBadRequestResponse({
    description: 'Invalid search parameters or unparseable query.',
  })
  async searchDocuments(
    @Query() query: SearchQueryDto,
    @Headers('x-user-id') headerUserId?: string,
  ): Promise<SearchResponseDto> {
    const userContext = this.extractUserContext(headerUserId);
    return this.searchDocumentsUseCase.execute(query, userContext);
  }

  @Get('v1/search/documents/suggestions')
  @ApiTags('Suggestions')
  @ApiOperation({
    operationId: 'getSearchSuggestions',
    summary: 'Return suggestions based on visible documents',
    description:
      'Provides type-ahead term recommendations matching a partial query string as defined in US-07 contract.',
  })
  @ApiOkResponse({
    description: 'List of matching suggestions.',
    type: SuggestResponseDto,
  })
  @ApiBadRequestResponse({
    description: 'Invalid suggestion parameters.',
  })
  async searchSuggestions(
    @Query() query: SuggestQueryDto,
    @Headers('x-user-id') headerUserId?: string,
  ): Promise<SuggestResponseDto> {
    return this.getSuggestionsUseCase.execute(
      query,
      this.extractUserContext(headerUserId),
    );
  }

  @Get('v1/search/documents/:documentId/similar')
  @ApiTags('Similar Documents')
  @ApiOperation({
    operationId: 'getSimilarDocuments',
    summary: 'Return similar documents based on document ID',
    description:
      'Retrieves documents that are semantically or lexically similar to a given document ID as defined in US-07 contract.',
  })
  @ApiOkResponse({
    description: 'List of similar documents.',
    type: SearchResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'Source document not found.',
  })
  async getSimilarDocuments(
    @Param('documentId', ParseIntPipe) documentId: number,
    @Query() query: SearchQueryDto,
    @Headers('x-user-id') headerUserId?: string,
  ): Promise<SearchResponseDto> {
    const userContext = this.extractUserContext(headerUserId);
    return this.getSimilarDocumentsUseCase.execute(
      documentId,
      query,
      userContext,
    );
  }

  // ==========================================
  // Backward-Compatible Aliases (Lab 6 / Legacy)
  // ==========================================

  @Get('search')
  @ApiOperation({
    summary: 'Search documents visible to caller (compatibility route)',
  })
  @ApiOkResponse({ type: SearchResponseDto })
  async search(
    @Query() query: SearchQueryDto,
    @Req() req?: Request,
    @Headers('x-user-id') headerUserId?: string,
  ): Promise<SearchResponseDto> {
    const userContext = this.extractUserContext(headerUserId);

    const hasExplicitPageSize =
      req?.query != null &&
      (Object.prototype.hasOwnProperty.call(req.query, 'pageSize') ||
        Object.prototype.hasOwnProperty.call(req.query, 'page_size'));
    const hasExplicitLimit =
      req?.query != null &&
      Object.prototype.hasOwnProperty.call(req.query, 'limit');

    const effectiveLimit = hasExplicitLimit
      ? query.limit!
      : hasExplicitPageSize
        ? query.pageSize!
        : (query.limit ?? 10);

    return this.searchDocumentsUseCase.execute(
      {
        ...query,
        pageSize: effectiveLimit,
        limit: effectiveLimit,
      },
      userContext,
    );
  }

  @Get('suggest')
  @ApiTags('Suggestions')
  @ApiOperation({
    summary: 'Retrieve search suggestions (compatibility route)',
  })
  @ApiOkResponse({ type: SuggestResponseDto })
  async suggest(
    @Query() query: SuggestQueryDto,
    @Headers('x-user-id') headerUserId?: string,
  ): Promise<SuggestResponseDto> {
    return this.getSuggestionsUseCase.execute(
      query,
      this.extractUserContext(headerUserId),
    );
  }
}
