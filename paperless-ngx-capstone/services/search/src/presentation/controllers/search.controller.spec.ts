import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { Request } from 'express';
import { SearchController } from './search.controller';
import { SearchDocumentsUseCase } from '../../application/use-cases/search-documents.use-case';
import { GetSuggestionsUseCase } from '../../application/use-cases/get-suggestions.use-case';
import { GetSimilarDocumentsUseCase } from '../../application/use-cases/get-similar-documents.use-case';

describe('SearchController', () => {
  let controller: SearchController;
  let mockSearchUseCase: Partial<SearchDocumentsUseCase>;
  let mockSuggestUseCase: Partial<GetSuggestionsUseCase>;
  let mockSimilarUseCase: Partial<GetSimilarDocumentsUseCase>;

  beforeEach(async () => {
    mockSearchUseCase = {
      execute: jest.fn().mockResolvedValue({
        items: [],
        pagination: {
          page: 1,
          pageSize: 20,
          totalItems: 0,
          totalPages: 1,
          limit: 20,
          total: 0,
        },
      }),
    };

    mockSuggestUseCase = {
      execute: jest.fn().mockResolvedValue({
        items: [{ text: 'tax', score: 1.0, type: 'tag', kind: 'tag' }],
      }),
    };

    mockSimilarUseCase = {
      execute: jest.fn().mockResolvedValue({
        items: [],
        pagination: {
          page: 1,
          pageSize: 10,
          totalItems: 0,
          totalPages: 1,
          limit: 10,
          total: 0,
        },
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [SearchController],
      providers: [
        {
          provide: SearchDocumentsUseCase,
          useValue: mockSearchUseCase,
        },
        {
          provide: GetSuggestionsUseCase,
          useValue: mockSuggestUseCase,
        },
        {
          provide: GetSimilarDocumentsUseCase,
          useValue: mockSimilarUseCase,
        },
      ],
    }).compile();

    controller = module.get<SearchController>(SearchController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should handle search request (legacy route)', async () => {
    const res = await controller.search({ q: 'test', page: 1, limit: 10 });
    expect(mockSearchUseCase.execute).toHaveBeenCalled();
    expect(res.pagination.total).toBe(0);
  });

  it('should preserve explicit pageSize=20 in search legacy route', async () => {
    const mockReq = { query: { pageSize: '20' } } as unknown as Request;
    await controller.search({ q: 'test', page: 1, pageSize: 20 }, mockReq);
    expect(mockSearchUseCase.execute).toHaveBeenCalledWith(
      expect.objectContaining({ pageSize: 20, limit: 20 }),
      undefined,
    );
  });

  it('should handle searchDocuments request (US-07 contract route)', async () => {
    const res = await controller.searchDocuments({
      q: 'invoice',
      page: 1,
      pageSize: 20,
    });
    expect(mockSearchUseCase.execute).toHaveBeenCalled();
    expect(res.pagination.totalItems).toBe(0);
  });

  it('should handle suggest request (legacy route)', async () => {
    const res = await controller.suggest({ q: 'ta', limit: 5 });
    expect(mockSuggestUseCase.execute).toHaveBeenCalledWith({
      q: 'ta',
      limit: 5,
    }, undefined);
    expect(res.items).toHaveLength(1);
  });

  it('should handle searchSuggestions request (US-07 contract route)', async () => {
    const res = await controller.searchSuggestions({ q: 'inv', limit: 5 });
    expect(mockSuggestUseCase.execute).toHaveBeenCalledWith({
      q: 'inv',
      limit: 5,
    }, undefined);
    expect(res.items).toHaveLength(1);
    expect(res.items[0].type).toBe('tag');
  });

  it('should handle getSimilarDocuments request (US-07 contract route)', async () => {
    const res = await controller.getSimilarDocuments(101, {});
    expect(mockSimilarUseCase.execute).toHaveBeenCalledWith(101, {}, undefined);
    expect(res.pagination).toBeDefined();
  });

  it('should throw NotFoundException in getSimilarDocuments if document does not exist', async () => {
    (mockSimilarUseCase.execute as jest.Mock).mockRejectedValueOnce(
      new NotFoundException('Document 999 not found'),
    );
    await expect(controller.getSimilarDocuments(999, {})).rejects.toThrow(
      'Document 999 not found',
    );
  });

  it('should pass user context when headers are present in searchDocuments', async () => {
    await controller.searchDocuments(
      { q: 'invoice' },
      'user-123',
    );
    expect(mockSearchUseCase.execute).toHaveBeenCalledWith(
      { q: 'invoice' },
      { userId: 'user-123' },
    );
  });
});
