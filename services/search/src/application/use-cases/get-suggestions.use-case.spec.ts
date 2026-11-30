import { Test, TestingModule } from '@nestjs/testing';
import { GetSuggestionsUseCase } from './get-suggestions.use-case';
import {
  SEARCH_ENGINE_PORT,
  SearchEnginePort,
} from '../interfaces/search-engine.port';
import { SuggestionItem } from '../../domain/entities/suggestion-item.entity';

describe('GetSuggestionsUseCase', () => {
  let useCase: GetSuggestionsUseCase;
  let mockSearchEngine: Partial<SearchEnginePort>;

  beforeEach(async () => {
    mockSearchEngine = {
      suggest: jest.fn().mockResolvedValue({
        items: [new SuggestionItem('invoice', 'title')],
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GetSuggestionsUseCase,
        {
          provide: SEARCH_ENGINE_PORT,
          useValue: mockSearchEngine,
        },
      ],
    }).compile();

    useCase = module.get<GetSuggestionsUseCase>(GetSuggestionsUseCase);
  });

  it('should be defined', () => {
    expect(useCase).toBeDefined();
  });

  it('should return empty items when query string is empty', async () => {
    const result = await useCase.execute({ q: '' });
    expect(result.items).toEqual([]);
    expect(mockSearchEngine.suggest).not.toHaveBeenCalled();
  });

  it('should return suggestions when query is provided', async () => {
    const result = await useCase.execute(
      { q: 'inv', limit: 5 },
      { userId: 'user-1', groups: ['group-1'] },
    );
    expect(mockSearchEngine.suggest).toHaveBeenCalledWith({
      q: 'inv',
      limit: 5,
      filters: {
        userId: 'user-1',
        userGroupIds: ['group-1'],
      },
    });
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ text: 'invoice', kind: 'title' });
    expect(result.items[0].type).toBe('title');
    expect(result.items[0].score).toBeDefined();
  });
});
