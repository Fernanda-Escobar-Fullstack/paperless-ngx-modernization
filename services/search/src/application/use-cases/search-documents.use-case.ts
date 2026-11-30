import { Inject, Injectable } from '@nestjs/common';
import {
  SEARCH_ENGINE_PORT,
  SearchEnginePort,
  SearchFilters,
} from '../interfaces/search-engine.port';
import { SearchQueryDto } from '../dto/search-query.dto';
import { DocumentHitDto, SearchResponseDto } from '../dto/search-response.dto';

export interface SearchUserContext {
  userId?: string;
  groups?: string[];
}

@Injectable()
export class SearchDocumentsUseCase {
  constructor(
    @Inject(SEARCH_ENGINE_PORT)
    private readonly searchEngine: SearchEnginePort,
  ) {}

  async execute(
    dto: SearchQueryDto,
    userContext?: SearchUserContext,
  ): Promise<SearchResponseDto> {
    const page = Math.max(1, dto.page || 1);
    const effectiveLimit = dto.limit ?? dto.pageSize ?? 20;
    const limit = Math.min(100, Math.max(1, effectiveLimit));

    const filters: SearchFilters = {
      documentTypeId: dto.documentTypeId,
      tagId: dto.tagId,
      from: dto.from || dto.createdAfter,
      to: dto.to || dto.createdBefore,
      userId: userContext?.userId,
      userGroupIds: userContext?.groups,
    };

    if (dto.tagIds) {
      filters.tagIds = dto.tagIds;
    }
    if (dto.correspondentId) {
      filters.correspondentId = dto.correspondentId;
    }

    const result = await this.searchEngine.search({
      q: dto.q?.trim() || undefined,
      filters,
      page,
      limit,
      ordering: dto.ordering,
    });

    const items: DocumentHitDto[] = result.items.map((item) => {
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
        documentType: item.documentTypeId ? `Type-${item.documentTypeId}` : null,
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
        page: result.pagination.page,
        pageSize: limit,
        totalItems: result.pagination.total,
        totalPages: Math.max(1, Math.ceil(result.pagination.total / limit)),
        limit,
        total: result.pagination.total,
      },
    };
  }
}
