import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { GetSimilarDocumentsUseCase } from './get-similar-documents.use-case';
import {
  SEARCH_ENGINE_PORT,
  SearchEnginePort,
} from '../interfaces/search-engine.port';
import { DocumentSearchResult } from '../../domain/entities/document-search-result.entity';
import { IndexedDocument } from '../../domain/entities/indexed-document.entity';

describe('GetSimilarDocumentsUseCase', () => {
  let useCase: GetSimilarDocumentsUseCase;
  let mockSearchEngine: Partial<SearchEnginePort>;

  beforeEach(async () => {
    mockSearchEngine = {
      getDocument: jest.fn().mockImplementation((id: number) => {
        if (id === 1) {
          return Promise.resolve(
            new IndexedDocument(
              1,
              1,
              'Vendor Cloud Hosting Invoice January',
              'Invoice for infrastructure cloud hosting and compute services rendered.',
              '2026-01-15T10:00:00Z',
              { viewUserIds: ['user-1'], viewGroupIds: [] },
              'user-1',
              undefined,
              1,
              1,
              [1, 2],
              '2026-01-15',
            ),
          );
        }
        return Promise.resolve(null);
      }),
      search: jest.fn().mockResolvedValue({
        items: [
          new DocumentSearchResult(
            1,
            'Vendor Cloud Hosting Invoice January',
            'Content 1',
            1,
            [1, 2],
            '2026-01-15',
            1.0,
            undefined,
            '2026-01-15T10:00:00Z',
            1,
          ),
          new DocumentSearchResult(
            4,
            'Payment Receipt - Software License',
            'Confirmed payment transaction for software.',
            1,
            [2],
            '2026-02-10',
            0.8,
            undefined,
            '2026-02-10T10:00:00Z',
            1,
          ),
        ],
        pagination: {
          page: 1,
          limit: 15,
          total: 2,
          totalPages: 1,
        },
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GetSimilarDocumentsUseCase,
        {
          provide: SEARCH_ENGINE_PORT,
          useValue: mockSearchEngine,
        },
      ],
    }).compile();

    useCase = module.get<GetSimilarDocumentsUseCase>(GetSimilarDocumentsUseCase);
  });

  it('should be defined', () => {
    expect(useCase).toBeDefined();
  });

  it('should retrieve similar documents excluding the source document itself', async () => {
    const result = await useCase.execute(1, {}, { userId: 'user-1' });
    expect(mockSearchEngine.getDocument).toHaveBeenCalledWith(1);
    expect(mockSearchEngine.search).toHaveBeenCalled();
    expect(result.items.some((item) => item.documentId === 1)).toBe(false);
    expect(result.items.some((item) => item.documentId === 4)).toBe(true);
    expect(result.items[0].updatedAt).toBe('2026-02-10T10:00:00Z');
  });

  it('should throw NotFoundException when document is not found', async () => {
    await expect(
      useCase.execute(999, {}, { userId: '1' }),
    ).rejects.toThrow(NotFoundException);
  });

  it('should not reveal a source document the user cannot view', async () => {
    await expect(
      useCase.execute(1, {}, { userId: 'other-user' }),
    ).rejects.toThrow(NotFoundException);
    expect(mockSearchEngine.search).not.toHaveBeenCalled();
  });
});

