import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException } from '@nestjs/common';
import { UpsertIndexedDocumentUseCase } from './upsert-indexed-document.use-case';
import {
  SEARCH_ENGINE_PORT,
  SearchEnginePort,
} from '../interfaces/search-engine.port';
import { IndexedDocument } from '../../domain/entities/indexed-document.entity';
import { IndexDocumentDto } from '../dto/index-document.dto';

describe('UpsertIndexedDocumentUseCase', () => {
  let useCase: UpsertIndexedDocumentUseCase;
  let mockSearchEngine: Partial<SearchEnginePort>;

  const sampleDto: IndexDocumentDto = {
    sourceVersion: 2,
    title: 'Updated Invoice',
    content: 'Full extracted text content for testing',
    updatedAt: '2026-02-18T10:00:00Z',
    permissions: {
      viewUserIds: ['user-1'],
      viewGroupIds: [],
    },
    documentTypeId: 1,
    tagIds: [1, 2],
    created: '2026-02-15',
  };

  beforeEach(async () => {
    mockSearchEngine = {
      getDocument: jest.fn().mockResolvedValue(null),
      upsertDocument: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UpsertIndexedDocumentUseCase,
        {
          provide: SEARCH_ENGINE_PORT,
          useValue: mockSearchEngine,
        },
      ],
    }).compile();

    useCase = module.get<UpsertIndexedDocumentUseCase>(
      UpsertIndexedDocumentUseCase,
    );
  });

  it('should be defined', () => {
    expect(useCase).toBeDefined();
  });

  it('should index new document when it does not exist in index', async () => {
    await useCase.execute(10, sampleDto);
    expect(mockSearchEngine.getDocument).toHaveBeenCalledWith(10);
    expect(mockSearchEngine.upsertDocument).toHaveBeenCalledWith(10, sampleDto);
  });

  it('should reject indexing if incoming sourceVersion is lower than indexed version', async () => {
    mockSearchEngine.getDocument = jest.fn().mockResolvedValue(
      new IndexedDocument(
        10,
        5,
        'Original Title',
        'Original Content',
        '2026-02-18T09:00:00Z',
        { viewUserIds: ['user-1'], viewGroupIds: [] },
      ),
    );

    await expect(useCase.execute(10, sampleDto)).rejects.toThrow(
      ConflictException,
    );
    expect(mockSearchEngine.upsertDocument).not.toHaveBeenCalled();
  });

  it('should accept idempotent replay of identical version and payload', async () => {
    mockSearchEngine.getDocument = jest.fn().mockResolvedValue(
      new IndexedDocument(
        10,
        2,
        sampleDto.title,
        sampleDto.content,
        sampleDto.updatedAt,
        { viewUserIds: ['user-1'], viewGroupIds: [] },
        undefined,
        {},
        undefined,
        sampleDto.documentTypeId,
        sampleDto.tagIds,
        sampleDto.created,
      ),
    );

    await useCase.execute(10, sampleDto);
    expect(mockSearchEngine.upsertDocument).not.toHaveBeenCalled();
  });

  it('should reject same version if permissions conflict', async () => {
    mockSearchEngine.getDocument = jest.fn().mockResolvedValue(
      new IndexedDocument(
        10,
        2,
        sampleDto.title,
        sampleDto.content,
        sampleDto.updatedAt,
        { viewUserIds: ['user-different'], viewGroupIds: [] },
        undefined,
        {},
        undefined,
        sampleDto.documentTypeId,
        sampleDto.tagIds,
        sampleDto.created,
      ),
    );

    await expect(useCase.execute(10, sampleDto)).rejects.toThrow(
      ConflictException,
    );
  });

  it('should reject same version if payload is conflicting', async () => {
    mockSearchEngine.getDocument = jest.fn().mockResolvedValue(
      new IndexedDocument(
        10,
        2,
        'Different Title',
        sampleDto.content,
        sampleDto.updatedAt,
        { viewUserIds: ['user-1'], viewGroupIds: [] },
      ),
    );

    await expect(useCase.execute(10, sampleDto)).rejects.toThrow(
      ConflictException,
    );
  });
});

