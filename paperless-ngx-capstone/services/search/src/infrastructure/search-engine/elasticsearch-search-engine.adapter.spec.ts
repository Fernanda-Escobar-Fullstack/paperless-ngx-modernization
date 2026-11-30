import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { ElasticsearchSearchEngineAdapter } from './elasticsearch-search-engine.adapter';
import { IndexDocumentDto } from '../../application/dto/index-document.dto';

describe('ElasticsearchSearchEngineAdapter', () => {
  let adapter: ElasticsearchSearchEngineAdapter;
  let mockConfigService: Partial<ConfigService>;

  beforeEach(async () => {
    mockConfigService = {
      get: jest.fn().mockImplementation((key: string) => {
        if (key === 'elasticsearchIndex' || key === 'ELASTICSEARCH_INDEX') {
          return 'test-search-index';
        }
        return null;
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ElasticsearchSearchEngineAdapter,
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
      ],
    }).compile();

    adapter = module.get<ElasticsearchSearchEngineAdapter>(
      ElasticsearchSearchEngineAdapter,
    );
  });

  it('should be defined', () => {
    expect(adapter).toBeDefined();
  });

  describe('isHealthy', () => {
    it('should return true when operating in resilient store mode without client', async () => {
      const healthy = await adapter.isHealthy();
      expect(healthy).toBe(true);
    });
  });

  describe('getDocument', () => {
    it('should return a seeded document by ID', async () => {
      const doc = await adapter.getDocument(1);
      expect(doc).toBeDefined();
      expect(doc?.documentId).toBe(1);
      expect(doc?.title).toContain('Vendor Cloud Hosting Invoice January');
    });

    it('should return null for non-existent document ID', async () => {
      const doc = await adapter.getDocument(99999);
      expect(doc).toBeNull();
    });
  });

  describe('upsertDocument', () => {
    it('should insert a new document successfully', async () => {
      const newDoc: IndexDocumentDto = {
        title: 'New Contract Agreement',
        content: 'Confidential employment contract details.',
        updatedAt: '2026-02-18T12:00:00Z',
        permissions: { viewUserIds: ['user-contract-1'], viewGroupIds: [] },
        sourceVersion: 1,
        correspondentId: 10,
        documentTypeId: 2,
        tagIds: [5, 6],
        ownerId: 'user-contract-1',
      };

      await adapter.upsertDocument(100, newDoc);

      const retrieved = await adapter.getDocument(100);
      expect(retrieved).toBeDefined();
      expect(retrieved?.documentId).toBe(100);
      expect(retrieved?.title).toBe('New Contract Agreement');
      expect(retrieved?.sourceVersion).toBe(1);
    });

    it('should update an existing document successfully', async () => {
      const updatedDoc: IndexDocumentDto = {
        title: 'Vendor Cloud Hosting Invoice January - Updated',
        content: 'Updated content with revised rates.',
        updatedAt: '2026-02-18T12:00:00Z',
        permissions: { viewUserIds: ['user-1'], viewGroupIds: [] },
        sourceVersion: 2,
      };

      await adapter.upsertDocument(1, updatedDoc);

      const retrieved = await adapter.getDocument(1);
      expect(retrieved?.title).toBe(
        'Vendor Cloud Hosting Invoice January - Updated',
      );
      expect(retrieved?.sourceVersion).toBe(2);
    });
  });

  describe('deleteDocument', () => {
    it('should set tombstone (isDeleted=true) for an existing document', async () => {
      await adapter.deleteDocument(2, 2);

      const retrieved = await adapter.getDocument(2);
      expect(retrieved).toBeDefined();
      expect(retrieved?.isDeleted).toBe(true);
      expect(retrieved?.sourceVersion).toBe(2);
    });

    it('should store tombstone even if document was not previously loaded', async () => {
      await adapter.deleteDocument(9999, 1);
      const retrieved = await adapter.getDocument(9999);
      expect(retrieved).toBeDefined();
      expect(retrieved?.isDeleted).toBe(true);
    });
  });

  describe('search', () => {
    it('should search documents matching query term and exclude deleted documents', async () => {
      await adapter.deleteDocument(1, 2);
      const result = await adapter.search({ q: 'Invoice' });
      expect(result.items.some((item) => item.documentId === 1)).toBe(false);
      expect(result.pagination.total).toBeDefined();
    });

    it('should filter search results by documentTypeId', async () => {
      const result = await adapter.search({
        filters: { documentTypeId: 1 },
      });
      expect(result.items.every((item) => item.documentTypeId === 1)).toBe(
        true,
      );
    });

    it('should filter search results by tagId', async () => {
      const result = await adapter.search({
        filters: { tagId: 2 },
      });
      expect(
        result.items.every((item) => item.tagIds?.includes(2) ?? false),
      ).toBe(true);
    });

    it('should filter search results by date range', async () => {
      const result = await adapter.search({
        filters: { from: '2026-01-01', to: '2026-01-31' },
      });
      expect(result.items.length).toBeGreaterThan(0);
      for (const item of result.items) {
        if (item.created) {
          expect(item.created >= '2026-01-01').toBe(true);
          expect(item.created <= '2026-01-31').toBe(true);
        }
      }
    });

    it('should respect document-level ACLs for userId and userGroupIds', async () => {
      const authorized = await adapter.search({
        filters: { userId: 'user-1' },
      });
      expect(authorized.items.length).toBeGreaterThan(0);

      const unauthorized = await adapter.search({
        filters: { userId: 'stranger-user', userGroupIds: [] },
      });
      expect(
        unauthorized.items.some((item) => item.ownerId === 'user-1'),
      ).toBe(false);
    });

    it('should sort results by title ordering', async () => {
      const result = await adapter.search({ ordering: 'title' });
      const titles = result.items.map((i) => i.title);
      const sorted = [...titles].sort((a, b) => a.localeCompare(b));
      expect(titles).toEqual(sorted);
    });

    it('should paginate results properly', async () => {
      const page1 = await adapter.search({ page: 1, limit: 2 });
      expect(page1.items.length).toBeLessThanOrEqual(2);
      expect(page1.pagination.page).toBe(1);
      expect(page1.pagination.limit).toBe(2);
    });
  });

  describe('suggest', () => {
    it('should return matching suggestions based on query substring', async () => {
      const res = await adapter.suggest({ q: 'inv', limit: 5 });
      expect(res.items).toBeDefined();
      expect(Array.isArray(res.items)).toBe(true);
    });

    it('should return empty list when no substring matches', async () => {
      const res = await adapter.suggest({ q: 'zzzznonexistent', limit: 5 });
      expect(res.items).toEqual([]);
    });
  });
});
