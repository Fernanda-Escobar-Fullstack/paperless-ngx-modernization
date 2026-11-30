import { Inject, Injectable } from '@nestjs/common';
import {
  SEARCH_ENGINE_PORT,
  SearchEnginePort,
} from '../interfaces/search-engine.port';
import { SuggestQueryDto } from '../dto/suggest-query.dto';
import { SuggestResponseDto } from '../dto/suggest-response.dto';
import { SearchUserContext } from './search-documents.use-case';

@Injectable()
export class GetSuggestionsUseCase {
  constructor(
    @Inject(SEARCH_ENGINE_PORT)
    private readonly searchEngine: SearchEnginePort,
  ) {}

  async execute(
    dto: SuggestQueryDto,
    userContext?: SearchUserContext,
  ): Promise<SuggestResponseDto> {
    const trimmed = dto.q?.trim() || '';
    if (!trimmed) {
      return { items: [] };
    }

    const limit = Math.min(20, Math.max(1, dto.limit || 5));
    const result = await this.searchEngine.suggest({
      q: trimmed,
      limit,
      filters: {
        userId: userContext?.userId,
        userGroupIds: userContext?.groups,
      },
    });

    return {
      items: result.items.map((s, index) => {
        const score = Number((1.0 - index * 0.05).toFixed(2));
        const type = s.kind || 'keyword';
        return {
          text: s.text,
          score,
          type,
          kind: type,
        };
      }),
    };
  }
}
