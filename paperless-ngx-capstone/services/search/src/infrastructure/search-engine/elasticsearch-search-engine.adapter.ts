import {
  Injectable,
  InternalServerErrorException,
  Logger,
  Optional,
  Inject,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client } from '@elastic/elasticsearch';
import type { SearchHit } from '@elastic/elasticsearch/lib/api/types';
import {
  SearchEnginePort,
  SearchOptions,
  SearchResultEnvelope,
  SuggestOptions,
  SuggestResultEnvelope,
} from '../../application/interfaces/search-engine.port';
import { DocumentSearchResult } from '../../domain/entities/document-search-result.entity';
import { SuggestionItem } from '../../domain/entities/suggestion-item.entity';
import { IndexedDocument } from '../../domain/entities/indexed-document.entity';
import { IndexDocumentDto } from '../../application/dto/index-document.dto';
import { canViewDocument } from '../../domain/document-visibility';
import {
  TEXT_EMBEDDING_PORT,
  TextEmbeddingPort,
} from '../../application/interfaces/text-embedding.port';
import { EmbeddedPassage } from '../../application/interfaces/text-embedding.port';

interface ElasticsearchHitSource {
  documentId: number;
  sourceVersion?: number;
  title: string;
  content: string;
  documentTypeId?: number;
  correspondentId?: number;
  tagIds?: number[];
  created?: string;
  updatedAt?: string;
  isDeleted?: boolean;
  ownerId?: string | null;
  viewUserIds?: string[];
  viewGroupIds?: string[];
  permissions?: {
    viewUserIds?: string[];
    viewGroupIds?: string[];
  };
  metadata?: Record<string, unknown>;
  semanticChunks?: EmbeddedPassage[];
}

@Injectable()
export class ElasticsearchSearchEngineAdapter
  implements SearchEnginePort, OnModuleInit
{
  private readonly logger = new Logger(ElasticsearchSearchEngineAdapter.name);
  private client: Client | null = null;
  private readonly indexName: string;
  private readonly productionMode: boolean;
  private readonly semanticSearchEnabled: boolean;
  private readonly semanticMinimumSimilarity: number;
  private isConnected = false;

  // In-memory resilient store for active & indexed documents (supporting offline/test operation)
  private readonly indexedDocuments = new Map<number, IndexedDocument>();

  constructor(
    private readonly configService: ConfigService,
    @Optional()
    @Inject(TEXT_EMBEDDING_PORT)
    private readonly textEmbedding?: TextEmbeddingPort,
  ) {
    this.productionMode =
      (this.configService.get<string>('nodeEnv') ||
        this.configService.get<string>('NODE_ENV')) === 'production';
    this.indexName =
      this.configService.get<string>('elasticsearchIndex') ||
      this.configService.get<string>('ELASTICSEARCH_INDEX') ||
      'codeforce-db-poc-documents';
    this.semanticSearchEnabled =
      this.configService.get<boolean>('searchSemanticEnabled') === true ||
      this.configService.get<string>('SEARCH_SEMANTIC_ENABLED') === 'true';
    this.semanticMinimumSimilarity =
      this.configService.get<number>('searchSemanticMinSimilarity') ??
      this.configService.get<number>('SEARCH_SEMANTIC_MIN_SIMILARITY') ??
      0.82;

    // Keep sample data out of the real production index and document ACL flow.
    if (!this.productionMode) {
      this.seedInitialDocuments();
    }
  }

  private seedInitialDocuments(): void {
    const seeds = [
      new IndexedDocument(
        1,
        1,
        'Vendor Cloud Hosting Invoice January',
        'Invoice for infrastructure cloud hosting and compute services rendered.',
        '2026-01-15T10:00:00Z',
        { viewUserIds: ['user-1'], viewGroupIds: [] },
        'user-1',
        {},
        1,
        1,
        [1, 2],
        '2026-01-15',
      ),
      new IndexedDocument(
        2,
        1,
        'Office Lease Agreement 2026',
        'Commercial property lease contract and payment terms agreement.',
        '2026-01-20T10:00:00Z',
        { viewUserIds: ['user-1'], viewGroupIds: [] },
        'user-1',
        {},
        2,
        2,
        [3],
        '2026-01-20',
      ),
      new IndexedDocument(
        3,
        1,
        'Annual Financial Audit Report',
        'Executive summary of corporate finance, tax and expenditure audit.',
        '2026-02-01T10:00:00Z',
        { viewUserIds: ['user-1'], viewGroupIds: [] },
        'user-1',
        {},
        3,
        3,
        [2, 4],
        '2026-02-01',
      ),
      new IndexedDocument(
        4,
        1,
        'Payment Receipt - Software License',
        'Confirmed payment transaction for development software subscriptions.',
        '2026-02-10T10:00:00Z',
        { viewUserIds: ['user-1'], viewGroupIds: [] },
        'user-1',
        {},
        1,
        1,
        [2],
        '2026-02-10',
      ),
      new IndexedDocument(
        5,
        1,
        'Quarterly Tax Filing Summary',
        'Federal and state corporate tax compliance report and filing receipts.',
        '2026-02-18T10:00:00Z',
        { viewUserIds: ['user-1'], viewGroupIds: [] },
        'user-1',
        {},
        2,
        3,
        [4],
        '2026-02-18',
      ),
    ];

    for (const doc of seeds) {
      this.indexedDocuments.set(doc.documentId, doc);
    }
  }

  async onModuleInit(): Promise<void> {
    const node =
      this.configService.get<string>('elasticsearchNode') ||
      this.configService.get<string>('ELASTICSEARCH_NODE') ||
      this.configService.get<string>('ELASTICSEARCH_URL');

    if (!node) {
      if (this.productionMode) {
        throw new Error('ELASTICSEARCH_NODE is required in production.');
      }
      this.logger.warn(
        'No ELASTICSEARCH_NODE configured; using local resilient search adapter mode.',
      );
      return;
    }

    try {
      this.client = new Client({
        node,
        auth: {
          username:
            this.configService.get<string>('elasticsearchUsername') ||
            this.configService.get<string>('ELASTICSEARCH_USERNAME') ||
            'elastic',
          password:
            this.configService.get<string>('elasticsearchPassword') ||
            this.configService.get<string>('ELASTICSEARCH_PASSWORD') ||
            '',
        },
        tls: {
          rejectUnauthorized:
            this.configService.get<boolean>(
              'elasticsearchRejectUnauthorized',
            ) === true ||
            this.configService.get<string>(
              'ELASTICSEARCH_REJECT_UNAUTHORIZED',
            ) === 'true',
        },
      });

      const ping = await this.client.ping();
      this.isConnected = ping;
      if (ping) {
        this.logger.log(
          `Connected successfully to Elasticsearch node: ${node}`,
        );
      }
    } catch (error) {
      this.isConnected = false;
      this.logger.warn(
        `Elasticsearch connection unavailable (${(error as Error).message}); maintaining resilient fallback.`,
      );
      if (this.productionMode) {
        throw new Error('Elasticsearch is required but unavailable in production.');
      }
    }
  }

  // ========================================================
  // Document Indexing Operations (US-11.4)
  // ========================================================

  async upsertDocument(documentId: number, dto: IndexDocumentDto): Promise<void> {
    if (this.productionMode && (!this.isConnected || !this.client)) {
      throw new ServiceUnavailableException(
        'Search storage is unavailable; the document was not indexed.',
      );
    }
    const previousDoc = this.indexedDocuments.get(documentId);

    const indexedDoc = new IndexedDocument(
      documentId,
      dto.sourceVersion,
      dto.title,
      dto.content,
      dto.updatedAt,
      {
        viewUserIds: dto.permissions?.viewUserIds || [],
        viewGroupIds: dto.permissions?.viewGroupIds || [],
      },
      dto.ownerId,
      dto.metadata,
      dto.correspondentId,
      dto.documentTypeId,
      dto.tagIds,
      dto.created,
      false,
    );

    let semanticChunks: EmbeddedPassage[] = [];
    if (this.semanticSearchEnabled) {
      if (!this.textEmbedding) {
        throw new ServiceUnavailableException(
          'Semantic search embedding is unavailable; the document was not indexed.',
        );
      }
      try {
        semanticChunks = await this.textEmbedding.embedDocument(
          dto.title,
          dto.content,
        );
      } catch (error) {
        const failureType = error instanceof Error ? error.name : 'UnknownError';
        this.logger.error(`Document embedding failed (${failureType}).`);
        throw new ServiceUnavailableException(
          'Semantic search indexing is temporarily unavailable; retry the document event.',
        );
      }
    }

    // Save to resilient local map
    this.indexedDocuments.set(documentId, indexedDoc);

    // Persist to real Elasticsearch if connected
    if (this.isConnected && this.client) {
      try {
        await this.client.index({
          index: this.indexName,
          id: String(documentId),
          document: {
            documentId,
            sourceVersion: dto.sourceVersion,
            title: dto.title,
            content: dto.content,
            updatedAt: dto.updatedAt,
            ownerId: dto.ownerId ?? null,
            permissions: {
              viewUserIds: dto.permissions?.viewUserIds || [],
              viewGroupIds: dto.permissions?.viewGroupIds || [],
            },
            viewUserIds: dto.permissions?.viewUserIds || [],
            viewGroupIds: dto.permissions?.viewGroupIds || [],
            metadata: dto.metadata || {},
            correspondentId: dto.correspondentId ?? null,
            documentTypeId: dto.documentTypeId ?? null,
            tagIds: dto.tagIds || [],
            created: dto.created ?? null,
            isDeleted: false,
            semanticChunks,
          },
          refresh: 'wait_for',
        });
        this.logger.log(
          `Document ${documentId} indexed successfully in Elasticsearch (v${dto.sourceVersion})`,
        );
      } catch (err) {
        if (previousDoc) {
          this.indexedDocuments.set(documentId, previousDoc);
        } else {
          this.indexedDocuments.delete(documentId);
        }
        this.logger.error(
          `Failed to index document ${documentId} in Elasticsearch: ${(err as Error).message}`,
        );
        throw new InternalServerErrorException(
          `Failed to index document ${documentId} in Elasticsearch: ${(err as Error).message}`,
        );
      }
    }
  }

  async deleteDocument(documentId: number, sourceVersion: number): Promise<void> {
    if (this.productionMode && (!this.isConnected || !this.client)) {
      throw new ServiceUnavailableException(
        'Search storage is unavailable; the document was not deleted from the index.',
      );
    }
    const existing = this.indexedDocuments.get(documentId);
    let previousSnapshot: IndexedDocument | undefined;
    if (existing) {
      previousSnapshot = new IndexedDocument(
        existing.documentId,
        existing.sourceVersion,
        existing.title,
        existing.content,
        existing.updatedAt,
        {
          viewUserIds: [...existing.permissions.viewUserIds],
          viewGroupIds: [...existing.permissions.viewGroupIds],
        },
        existing.ownerId,
        existing.metadata ? { ...existing.metadata } : undefined,
        existing.correspondentId,
        existing.documentTypeId,
        existing.tagIds ? [...existing.tagIds] : undefined,
        existing.created,
        existing.isDeleted,
      );
      existing.isDeleted = true;
      existing.sourceVersion = sourceVersion;
    } else {
      // Store tombstone
      this.indexedDocuments.set(
        documentId,
        new IndexedDocument(
          documentId,
          sourceVersion,
          '',
          '',
          new Date().toISOString(),
          { viewUserIds: [], viewGroupIds: [] },
          null,
          {},
          null,
          null,
          [],
          null,
          true,
        ),
      );
    }

    if (this.isConnected && this.client) {
      try {
        await this.client.update({
          index: this.indexName,
          id: String(documentId),
          doc: { isDeleted: true, sourceVersion },
          refresh: 'wait_for',
        });
        this.logger.log(
          `Document ${documentId} tombstone updated in Elasticsearch (v${sourceVersion})`,
        );
      } catch (err) {
        if (previousSnapshot) {
          this.indexedDocuments.set(documentId, previousSnapshot);
        } else {
          this.indexedDocuments.delete(documentId);
        }
        this.logger.error(
          `Could not update tombstone for document ${documentId} in Elasticsearch: ${(err as Error).message}`,
        );
        throw new InternalServerErrorException(
          `Failed to delete document ${documentId} in Elasticsearch: ${(err as Error).message}`,
        );
      }
    }
  }

  async getDocument(documentId: number): Promise<IndexedDocument | null> {
    if (this.indexedDocuments.has(documentId)) {
      return this.indexedDocuments.get(documentId) || null;
    }

    if (this.isConnected && this.client) {
      try {
        const res = await this.client.get<ElasticsearchHitSource>({
          index: this.indexName,
          id: String(documentId),
        });
        if (res.found && res._source) {
          const s = res._source;
          const viewUserIds =
            s.permissions?.viewUserIds || s.viewUserIds || [];
          const viewGroupIds =
            s.permissions?.viewGroupIds || s.viewGroupIds || [];
          const permissions = { viewUserIds, viewGroupIds };
          const ownerId = s.ownerId ?? null;
          const metadata = s.metadata || {};

          const doc = new IndexedDocument(
            s.documentId,
            s.sourceVersion || 1,
            s.title,
            s.content,
            s.updatedAt || new Date().toISOString(),
            permissions,
            ownerId,
            metadata,
            s.correspondentId,
            s.documentTypeId,
            s.tagIds,
            s.created,
            s.isDeleted || false,
          );
          this.indexedDocuments.set(documentId, doc);
          return doc;
        }
      } catch {
        return null;
      }
    }

    return null;
  }

  // ========================================================
  // Search & Suggestion Operations
  // ========================================================

  private buildElasticsearchFilters(options: SearchOptions): Record<string, unknown>[] {
    const filter: Record<string, unknown>[] = [
      { term: { isDeleted: false } },
    ];

    if (options.filters?.documentTypeId) {
      filter.push({ term: { documentTypeId: options.filters.documentTypeId } });
    }
    if (options.filters?.correspondentId) {
      filter.push({ term: { correspondentId: options.filters.correspondentId } });
    }
    if (options.filters?.tagId) {
      filter.push({ term: { tagIds: options.filters.tagId } });
    }
    if (options.filters?.tagIds?.length) {
      filter.push({ terms: { tagIds: options.filters.tagIds } });
    }

    const fromDate = options.filters?.from || options.filters?.createdAfter;
    const toDate = options.filters?.to || options.filters?.createdBefore;
    if (fromDate || toDate) {
      const range: Record<string, string> = {};
      if (fromDate) range.gte = fromDate;
      if (toDate) range.lte = toDate;
      filter.push({ range: { created: range } });
    }

    if (
      options.filters?.userId ||
      (options.filters?.userGroupIds && options.filters.userGroupIds.length > 0)
    ) {
      const authShould: Record<string, unknown>[] = [];
      if (options.filters?.userId) {
        authShould.push({ term: { ownerId: options.filters.userId } });
        authShould.push({ term: { viewUserIds: options.filters.userId } });
      }
      if (options.filters?.userGroupIds?.length) {
        authShould.push({ terms: { viewGroupIds: options.filters.userGroupIds } });
      }
      authShould.push({
        bool: {
          must_not: [
            { exists: { field: 'viewUserIds' } },
            { exists: { field: 'viewGroupIds' } },
            { exists: { field: 'ownerId' } },
          ],
        },
      });
      filter.push({ bool: { should: authShould, minimum_should_match: 1 } });
    }
    return filter;
  }

  private buildLexicalMust(options: SearchOptions): Record<string, unknown>[] {
    if (!options.q?.trim()) return [{ match_all: {} }];
    return [
      {
        multi_match: {
          query: options.q.trim(),
          fields: ['title^3', 'content', 'title.prefix^1.5', 'content.prefix^0.5'],
          operator: 'and',
        },
      },
    ];
  }

  buildElasticsearchQuery(options: SearchOptions): Record<string, unknown> {
    const filter = this.buildElasticsearchFilters(options);
    const must = this.buildLexicalMust(options);

    const page = options.page || 1;
    const limit = options.limit || 10;
    const fromOffset = (page - 1) * limit;

    let sort: Record<string, unknown>[] = [{ documentId: { order: 'asc' } }];
    if (options.ordering === 'title') {
      sort = [
        { 'title.keyword': { order: 'asc', unmapped_type: 'keyword' } },
        { documentId: { order: 'asc' } },
      ];
    } else if (options.ordering === 'created') {
      sort = [
        { created: { order: 'desc', unmapped_type: 'date' } },
        { documentId: { order: 'asc' } },
      ];
    } else if (options.q && options.q.trim()) {
      sort = [
        { _score: { order: 'desc' } },
        { documentId: { order: 'asc' } },
      ];
    }

    return {
      from: fromOffset,
      size: limit,
      track_total_hits: true,
      query: {
        bool: {
          must,
          filter,
        },
      },
      sort,
    };
  }

  private async searchHybrid(
    options: SearchOptions,
    queryVector: number[],
    page: number,
    limit: number,
  ): Promise<SearchResultEnvelope> {
    if (!this.client) {
      throw new ServiceUnavailableException('Elasticsearch is unavailable.');
    }

    const rankWindow = Math.min(1000, Math.max(100, page * limit + limit));
    const filters = this.buildElasticsearchFilters(options);
    const [lexicalResponse, semanticResponse] = await Promise.all([
      this.client.search<ElasticsearchHitSource>({
        index: this.indexName,
        from: 0,
        size: rankWindow,
        track_total_hits: true,
        _source: { excludes: ['semanticChunks'] },
        query: {
          bool: {
            must: this.buildLexicalMust(options),
            filter: filters,
          },
        },
        sort: [{ _score: { order: 'desc' } }, { documentId: { order: 'asc' } }],
      }),
      this.client.search<ElasticsearchHitSource>({
        index: this.indexName,
        size: rankWindow,
        _source: { excludes: ['semanticChunks'] },
        knn: {
          field: 'semanticChunks.vector',
          query_vector: queryVector,
          k: rankWindow,
          num_candidates: Math.min(10_000, rankWindow * 5),
          similarity: this.semanticMinimumSimilarity,
          filter: { bool: { filter: filters } },
        },
      }),
    ]);

    // Reciprocal Rank Fusion is done in Search so it works with Elasticsearch
    // Basic, whose license does not permit the native RRF retriever.
    const rankConstant = 60;
    const rankedCandidates = new Map<
      string,
      { hit: SearchHit<ElasticsearchHitSource>; score: number }
    >();
    const addRankedHits = (
      hits: SearchHit<ElasticsearchHitSource>[],
    ): void => {
      hits.forEach((hit, rank) => {
        const documentKey = hit._id || String(hit._source?.documentId);
        if (!documentKey || documentKey === 'undefined' || !hit._source) return;
        const candidate = rankedCandidates.get(documentKey);
        const fusedScore = 1 / (rankConstant + rank + 1);
        if (candidate) candidate.score += fusedScore;
        else rankedCandidates.set(documentKey, { hit, score: fusedScore });
      });
    };

    addRankedHits(lexicalResponse.hits.hits);
    addRankedHits(semanticResponse.hits.hits);

    const rankedHits = [...rankedCandidates.values()].sort(
      (left, right) =>
        right.score - left.score ||
        String(left.hit._id).localeCompare(String(right.hit._id)),
    );
    const start = (page - 1) * limit;
    const items = rankedHits
      .slice(start, start + limit)
      .map(({ hit, score }) => this.mapSearchHit(hit, score));
    const lexicalTotal =
      typeof lexicalResponse.hits.total === 'number'
        ? lexicalResponse.hits.total
        : lexicalResponse.hits.total?.value || 0;
    const semanticTotal =
      typeof semanticResponse.hits.total === 'number'
        ? semanticResponse.hits.total
        : semanticResponse.hits.total?.value || 0;
    const total = Math.max(lexicalTotal, semanticTotal, rankedHits.length);

    return {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  private mapSearchHit(
    hit: SearchHit<ElasticsearchHitSource>,
    score?: number,
  ): DocumentSearchResult {
    const source = hit._source as ElasticsearchHitSource;
    return new DocumentSearchResult(
      source.documentId,
      source.title,
      source.content,
      source.documentTypeId,
      source.tagIds,
      source.created,
      score ?? hit._score ?? undefined,
      hit.highlight,
      source.updatedAt,
      source.correspondentId,
      source.ownerId,
      {
        viewUserIds: source.permissions?.viewUserIds || source.viewUserIds || [],
        viewGroupIds:
          source.permissions?.viewGroupIds || source.viewGroupIds || [],
      },
    );
  }

  async search(options: SearchOptions): Promise<SearchResultEnvelope> {
    const page = Math.max(1, options.page || 1);
    const limit = Math.max(1, options.limit || 10);

    if (this.isConnected && this.client) {
      try {
        if (
          this.semanticSearchEnabled &&
          this.textEmbedding &&
          options.q?.trim() &&
          options.q.trim().split(/\s+/).filter(Boolean).length >= 2 &&
          page * limit <= 1000 &&
          (!options.ordering || options.ordering === 'relevance')
        ) {
          try {
            const queryVector = await this.textEmbedding.embedQuery(options.q);
            return await this.searchHybrid(
              options,
              queryVector,
              page,
              limit,
            );
          } catch (error) {
            const failureType = error instanceof Error ? error.name : 'UnknownError';
            this.logger.warn(
              `Hybrid search unavailable (${failureType}); using lexical search.`,
            );
          }
        }
        const response = await this.client.search<ElasticsearchHitSource>({
          index: this.indexName,
          ...this.buildElasticsearchQuery(options),
          _source: { excludes: ['semanticChunks'] },
        });

        const total =
          typeof response.hits.total === 'number'
            ? response.hits.total
            : response.hits.total?.value || 0;

        const items = response.hits.hits.map((hit) => this.mapSearchHit(hit));

        return {
          items,
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit) || 1,
          },
        };
      } catch (err) {
        const failureType = err instanceof Error ? err.name : 'UnknownError';
        this.logger.error(`Elasticsearch search request failed (${failureType}).`);
        if (this.productionMode) {
          throw new ServiceUnavailableException(
            'Search storage is unavailable; retry the search request.',
          );
        }
      }
    }

    if (this.productionMode) {
      throw new ServiceUnavailableException(
        'Search storage is unavailable; retry the search request.',
      );
    }

    // Local in-memory search over active (non-deleted) indexed documents
    return this.fallbackSearch(options, page, limit);
  }

  async suggest(options: SuggestOptions): Promise<SuggestResultEnvelope> {
    const q = options.q?.toLowerCase().trim() || '';
    const limit = options.limit || 5;

    if (!q) {
      return { items: [] };
    }

    const candidateTerms: SuggestionItem[] = [
      new SuggestionItem('invoice', 'title'),
      new SuggestionItem('invoices', 'title'),
      new SuggestionItem('agreement', 'title'),
      new SuggestionItem('audit', 'title'),
      new SuggestionItem('receipt', 'title'),
      new SuggestionItem('financial report', 'documentType'),
      new SuggestionItem('tax', 'tag'),
      new SuggestionItem('finance', 'tag'),
      new SuggestionItem('payment', 'keyword'),
      new SuggestionItem('vendor', 'keyword'),
    ];

    // Also extract terms from newly indexed documents
    for (const doc of this.indexedDocuments.values()) {
      if (
        canViewDocument(doc, {
          userId: options.filters?.userId ?? '',
          groups: options.filters?.userGroupIds,
        }) && doc.title
      ) {
        const words = doc.title.split(/\s+/);
        for (const word of words) {
          if (word.length >= 3 && !candidateTerms.some((t) => t.text.toLowerCase() === word.toLowerCase())) {
            candidateTerms.push(new SuggestionItem(word.toLowerCase(), 'title'));
          }
        }
      }
    }

    const matched = candidateTerms
      .filter((term) => term.text.toLowerCase().includes(q))
      .slice(0, limit);

    return { items: matched };
  }

  private fallbackSearch(
    options: SearchOptions,
    page: number,
    limit: number,
  ): SearchResultEnvelope {
    // Only search through non-deleted indexed documents
    let docs = Array.from(this.indexedDocuments.values()).filter(
      (d) => !d.isDeleted,
    );

    if (options.q && options.q.trim()) {
      const q = options.q.toLowerCase().trim();
      docs = docs.filter(
        (doc) =>
          doc.title.toLowerCase().includes(q) ||
          doc.content.toLowerCase().includes(q),
      );
    }

    if (options.filters?.documentTypeId) {
      docs = docs.filter(
        (doc) => doc.documentTypeId === options.filters?.documentTypeId,
      );
    }

    if (options.filters?.correspondentId) {
      docs = docs.filter(
        (doc) => doc.correspondentId === options.filters?.correspondentId,
      );
    }

    if (options.filters?.tagId) {
      docs = docs.filter((doc) =>
        doc.tagIds?.includes(options.filters?.tagId as number),
      );
    }

    if (options.filters?.tagIds && options.filters.tagIds.length > 0) {
      docs = docs.filter((doc) =>
        options.filters?.tagIds?.some((t) => doc.tagIds?.includes(t)),
      );
    }

    const fromDate = options.filters?.from || options.filters?.createdAfter;
    if (fromDate) {
      docs = docs.filter((doc) => !doc.created || doc.created >= fromDate);
    }

    const toDate = options.filters?.to || options.filters?.createdBefore;
    if (toDate) {
      docs = docs.filter((doc) => !doc.created || doc.created <= toDate);
    }

    if (
      options.filters?.userId ||
      (options.filters?.userGroupIds && options.filters.userGroupIds.length > 0)
    ) {
      const uId = options.filters.userId;
      const grps = options.filters.userGroupIds || [];
      docs = docs.filter((doc) => {
        const isPublic =
          (!doc.permissions?.viewUserIds ||
            doc.permissions.viewUserIds.length === 0) &&
          (!doc.permissions?.viewGroupIds ||
            doc.permissions.viewGroupIds.length === 0) &&
          !doc.ownerId;
        if (isPublic) return true;

        if (
          uId &&
          (doc.ownerId === uId || doc.permissions?.viewUserIds?.includes(uId))
        ) {
          return true;
        }
        if (
          grps.length > 0 &&
          doc.permissions?.viewGroupIds?.some((g) => grps.includes(g))
        ) {
          return true;
        }
        return false;
      });
    }
    if (options.ordering === 'title') {
      docs.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
    } else if (options.ordering === 'created') {
      docs.sort((a, b) => ((b.created || '') > (a.created || '') ? 1 : -1));
    } else if (options.q && options.q.trim()) {
      const q = options.q.toLowerCase().trim();
      docs.sort((a, b) => {
        const aTitle = a.title?.toLowerCase().includes(q) ? 1 : 0;
        const bTitle = b.title?.toLowerCase().includes(q) ? 1 : 0;
        if (aTitle !== bTitle) return bTitle - aTitle;
        return a.documentId - b.documentId;
      });
    } else {
      docs.sort((a, b) => a.documentId - b.documentId);
    }

    const total = docs.length;
    const startIndex = (page - 1) * limit;
    const pageDocs = docs.slice(startIndex, startIndex + limit);

    const items = pageDocs.map(
      (doc) =>
        new DocumentSearchResult(
          doc.documentId,
          doc.title,
          doc.content,
          doc.documentTypeId ?? undefined,
          doc.tagIds,
          doc.created ?? undefined,
          1.0,
          undefined,
          doc.updatedAt,
          doc.correspondentId,
          doc.ownerId,
          doc.permissions,
        ),
    );

    return {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async isHealthy(): Promise<boolean> {
    if (this.client) {
      try {
        const ping = await this.client.ping();
        this.isConnected = ping;
        return ping;
      } catch {
        this.isConnected = false;
        return false;
      }
    }
    return !this.productionMode;
  }
}
