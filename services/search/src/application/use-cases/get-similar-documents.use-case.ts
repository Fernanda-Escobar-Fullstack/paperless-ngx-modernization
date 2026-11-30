import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  SEARCH_ENGINE_PORT,
  SearchEnginePort,
} from '../interfaces/search-engine.port';
import { SearchQueryDto } from '../dto/search-query.dto';
import { DocumentHitDto, SearchResponseDto } from '../dto/search-response.dto';
import { SearchUserContext } from './search-documents.use-case';
import { canViewDocument } from '../../domain/document-visibility';

@Injectable()
export class GetSimilarDocumentsUseCase {
  constructor(
    @Inject(SEARCH_ENGINE_PORT)
    private readonly searchEngine: SearchEnginePort,
  ) {}

  async execute(
    documentId: number,
    dto: SearchQueryDto,
    userContext?: SearchUserContext,
  ): Promise<SearchResponseDto> {
    const sourceDoc = await this.searchEngine.getDocument(documentId);
    if (!sourceDoc || !canViewDocument(sourceDoc, userContext)) {
      throw new NotFoundException(`Document ${documentId} not found`);
    }

    // Extract significant terms from the source document to query for similarity
    const rawTerms = (dto.q || sourceDoc.title)
      .replace(/[^\w\s]/gi, ' ')
      .trim();
    const stopWords = new Set([
      'the',
      'and',
      'for',
      'with',
      'from',
      'this',
      'that',
      'which',
      'invoice',
      'report',
    ]);
    const terms =
      rawTerms
        .split(/\s+/)
        .filter((w) => w.length > 3 && !stopWords.has(w.toLowerCase()))
        .join(' ') || rawTerms;

    const page = Math.max(1, dto.page || 1);
    const limit = Math.min(100, Math.max(1, dto.pageSize || dto.limit || 10));

    const result = await this.searchEngine.search({
      q: terms,
      filters: {
        documentTypeId: dto.documentTypeId ?? sourceDoc.documentTypeId,
        userId: userContext?.userId,
        userGroupIds: userContext?.groups,
      },
      page,
      limit: limit + 5,
    });

    const filtered = result.items
      .filter((item) => item.documentId !== documentId)
      .slice(0, limit);

    const items: DocumentHitDto[] = filtered.map((item) => {
      const createdAt = item.created
        ? item.created.includes('T')
          ? item.created
          : `${item.created}T00:00:00Z`
        : null;

      const updatedAt =
        item.updatedAt ||
        (createdAt ?? new Date().toISOString());

      return {
        documentId: item.documentId,
        title: item.title,
        snippet:
          item.highlights?.content?.[0] ||
          item.content?.slice(0, 160) ||
          item.title,
        content: item.content,
        score: item.score ?? 1.0,
        correspondent: item.correspondentId
          ? `Correspondent-${item.correspondentId}`
          : null,
        documentType: item.documentTypeId
          ? `Type-${item.documentTypeId}`
          : null,
        tags: item.tagIds ? item.tagIds.map((t) => `tag-${t}`) : [],
        createdAt,
        updatedAt,
        correspondentId: item.correspondentId ?? null,
        documentTypeId: item.documentTypeId ?? null,
        tagIds: item.tagIds ?? [],
        created: item.created ?? null,
        highlights: item.highlights,
      };
    });

    return {
      items,
      pagination: {
        page,
        pageSize: limit,
        totalItems: items.length,
        totalPages: Math.max(1, Math.ceil(items.length / limit)),
        limit,
        total: items.length,
      },
    };
  }
}

