import { Test, TestingModule } from '@nestjs/testing';
import { SearchDocumentsUseCase } from './search-documents.use-case';
import {
  SEARCH_ENGINE_PORT,
  SearchEnginePort,
} from '../interfaces/search-engine.port';
import { DocumentSearchResult } from '../../domain/entities/document-search-result.entity';

describe('SearchDocumentsUseCase', () => {
  let useCase: SearchDocumentsUseCase;
  let mockSearchEngine: Partial<SearchEnginePort>;

  beforeEach(async () => {
    mockSearchEngine = {
      search: jest.fn().mockResolvedValue({
        items: [
          new DocumentSearchResult(
            1,
            'Test Doc',
            'Content for testing',
            1,
            [1],
          ),
        ],

        pagination: {
          page: 1,
          
          limit: 10,
          total: 1,
          totalPages: 1,
        },
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SearchDocumentsUseCase,
        {
          provide: SEARCH_ENGINE_PORT,
          useValue: mockSearchEngine,
        },
      ],
    }).compile();

    useCase = module.get<SearchDocumentsUseCase>(SearchDocumentsUseCase);
  });

  it('should be defined', () => {
    expect(useCase).toBeDefined();
  });

  it('should execute search with filters and pagination', async () => {
    const result = await useCase.execute({
      q: 'invoice',
      documentTypeId: 1,
      tagId: 2,
      from: '2026-01-01',
      to: '2026-12-31',
      page: 1,
      limit: 10,
    });

    expect(mockSearchEngine.search).toHaveBeenCalledWith({
      q: 'invoice',
      filters: {
        documentTypeId: 1,
        tagId: 2,
        from: '2026-01-01',
        to: '2026-12-31',
      },
      page: 1,
      limit: 10,
    });
    expect(result.items).toHaveLength(1);
    expect(result.pagination.total).toBe(1);
  });
});
