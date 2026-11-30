import { Test, TestingModule } from '@nestjs/testing';
import { IndexManagementController } from './index-management.controller';
import { UpsertIndexedDocumentUseCase } from '../../application/use-cases/upsert-indexed-document.use-case';
import { DeleteIndexedDocumentUseCase } from '../../application/use-cases/delete-indexed-document.use-case';
import { GetIndexedDocumentUseCase } from '../../application/use-cases/get-indexed-document.use-case';
import { IndexDocumentDto } from '../../application/dto/index-document.dto';
import { IndexedDocument } from '../../domain/entities/indexed-document.entity';

describe('IndexManagementController', () => {
  let controller: IndexManagementController;
  let mockUpsertUseCase: Partial<UpsertIndexedDocumentUseCase>;
  let mockDeleteUseCase: Partial<DeleteIndexedDocumentUseCase>;
  let mockGetUseCase: Partial<GetIndexedDocumentUseCase>;

  const sampleDto: IndexDocumentDto = {
    sourceVersion: 1,
    title: 'Test Document',
    content: 'Indexed document content',
    updatedAt: '2026-02-18T12:00:00Z',
    permissions: { viewUserIds: ['user-1'], viewGroupIds: [] },
  };

  beforeEach(async () => {
    mockUpsertUseCase = {
      execute: jest.fn().mockResolvedValue(undefined),
    };
    mockDeleteUseCase = {
      execute: jest.fn().mockResolvedValue(undefined),
    };
    mockGetUseCase = {
      execute: jest.fn().mockResolvedValue(
        new IndexedDocument(
          10,
          1,
          'Test Document',
          'Indexed document content',
          '2026-02-18T12:00:00Z',
          { viewUserIds: ['user-1'], viewGroupIds: [] },
        ),
      ),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [IndexManagementController],
      providers: [
        {
          provide: UpsertIndexedDocumentUseCase,
          useValue: mockUpsertUseCase,
        },
        {
          provide: DeleteIndexedDocumentUseCase,
          useValue: mockDeleteUseCase,
        },
        {
          provide: GetIndexedDocumentUseCase,
          useValue: mockGetUseCase,
        },
      ],
    }).compile();

    controller = module.get<IndexManagementController>(
      IndexManagementController,
    );
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should handle upsertDocument request', async () => {
    await controller.upsertDocument(10, sampleDto);
    expect(mockUpsertUseCase.execute).toHaveBeenCalledWith(10, sampleDto);
  });

  it('should handle deleteDocument request', async () => {
    await controller.deleteDocument(10, { sourceVersion: 2 });
    expect(mockDeleteUseCase.execute).toHaveBeenCalledWith(10, 2);
  });

  it('should handle getDocument request', async () => {
    const doc = await controller.getDocument(10);
    expect(mockGetUseCase.execute).toHaveBeenCalledWith(10);
    expect(doc.documentId).toBe(10);
  });
});

