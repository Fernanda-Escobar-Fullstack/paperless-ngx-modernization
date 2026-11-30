import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException } from '@nestjs/common';
import { DeleteIndexedDocumentUseCase } from './delete-indexed-document.use-case';
import {
  SEARCH_ENGINE_PORT,
  SearchEnginePort,
} from '../interfaces/search-engine.port';
import { IndexedDocument } from '../../domain/entities/indexed-document.entity';

describe('DeleteIndexedDocumentUseCase', () => {
  let useCase: DeleteIndexedDocumentUseCase;
  let mockSearchEngine: Partial<SearchEnginePort>;

  beforeEach(async () => {
    mockSearchEngine = {
      getDocument: jest.fn().mockResolvedValue(null),
      deleteDocument: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DeleteIndexedDocumentUseCase,
        {
          provide: SEARCH_ENGINE_PORT,
          useValue: mockSearchEngine,
        },
      ],
    }).compile();

    useCase = module.get<DeleteIndexedDocumentUseCase>(
      DeleteIndexedDocumentUseCase,
    );
  });

  it('should be defined', () => {
    expect(useCase).toBeDefined();
  });

  it('should delete document and store tombstone', async () => {
    mockSearchEngine.getDocument = jest.fn().mockResolvedValue(
      new IndexedDocument(
        10,
        1,
        'Doc',
        'Content',
        '2026-01-01',
        { viewUserIds: [], viewGroupIds: [] },
      ),
    );

    await useCase.execute(10, 2);
    expect(mockSearchEngine.deleteDocument).toHaveBeenCalledWith(10, 2);
  });

  it('should reject delete if sourceVersion is lower than existing document version', async () => {
    mockSearchEngine.getDocument = jest.fn().mockResolvedValue(
      new IndexedDocument(
        10,
        5,
        'Doc',
        'Content',
        '2026-01-01',
        { viewUserIds: [], viewGroupIds: [] },
      ),
    );

    await expect(useCase.execute(10, 3)).rejects.toThrow(ConflictException);
    expect(mockSearchEngine.deleteDocument).not.toHaveBeenCalled();
  });

  it('should be idempotent if document is already tombstoned at same version', async () => {
    mockSearchEngine.getDocument = jest.fn().mockResolvedValue(
      new IndexedDocument(
        10,
        2,
        '',
        '',
        '2026-01-01',
        { viewUserIds: [], viewGroupIds: [] },
        null,
        {},
        null,
        null,
        [],
        null,
        true, // isDeleted
      ),
    );

    await useCase.execute(10, 2);
    expect(mockSearchEngine.deleteDocument).not.toHaveBeenCalled();
  });
});

