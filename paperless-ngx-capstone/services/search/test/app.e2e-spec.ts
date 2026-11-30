import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { AppModule } from './../src/app.module';
import { TEXT_EMBEDDING_PORT } from '../src/application/interfaces/text-embedding.port';
import { ProblemDetailsExceptionFilter } from '../src/presentation/filters/problem-details-exception.filter';

describe('Search Microservice (e2e)', () => {
  let app: INestApplication;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(TEXT_EMBEDDING_PORT)
      .useValue({
        embedQuery: async () => [],
        embedDocument: async () => [],
      })
      .compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1', {
      exclude: [
        'health',
        'health/{*path}',
        'v1/{*path}',
        'docs',
        'docs/{*path}',
      ],
    });
    app.useGlobalFilters(new ProblemDetailsExceptionFilter());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('/health (GET)', () => {
    return request(app.getHttpServer()).get('/health').expect(200).expect({
      status: 'ok',
      service: 'search-microservice',
    });
  });

  it('/health/live (GET) returns liveness probe', async () => {
    const response = await request(app.getHttpServer())
      .get('/health/live')
      .expect(200);

    expect(response.body).toHaveProperty('status', 'ok');
    expect(response.body).toHaveProperty('service', 'search');
    expect(response.body).toHaveProperty('timestamp');
  });

  it('/health/ready (GET) returns readiness probe', async () => {
    const response = await request(app.getHttpServer())
      .get('/health/ready')
      .expect(200);

    expect(response.body).toHaveProperty('status', 'ok');
    expect(response.body).toHaveProperty('service', 'search');
    expect(response.body.dependencies).toHaveProperty('elasticsearch', 'ok');
  });

  // ========================================================
  // US-11.4: Document Indexing & Search End-to-End Lifecycle
  // ========================================================

  it('US-11.4 Lifecycle: Index document -> Search document -> Conflict check -> Delete document -> Verify absence', async () => {
    const newDoc = {
      sourceVersion: 1,
      title: 'Global Supply Chain Logistics Report Q1',
      content:
        'Detailed maritime freight and distribution centers operational audit report.',
      updatedAt: '2026-02-18T10:00:00Z',
      permissions: {
        viewUserIds: ['user-supply'],
        viewGroupIds: ['logistics-team'],
      },
      documentTypeId: 3,
      tagIds: [10, 20],
      created: '2026-02-15',
    };

    // 1. Index document (PUT /v1/search/index/documents/501) -> 204 No Content
    await request(app.getHttpServer())
      .put('/v1/search/index/documents/501')
      .set('X-Correlation-ID', 'corr-index-501')
      .send(newDoc)
      .expect(204);

    // 2. Inspect indexed document (GET /v1/search/index/documents/501) -> 200 OK
    const getRes = await request(app.getHttpServer())
      .get('/v1/search/index/documents/501')
      .expect(200);

    expect(getRes.body).toHaveProperty('documentId', 501);
    expect(getRes.body).toHaveProperty('title', newDoc.title);
    expect(getRes.body).toHaveProperty('sourceVersion', 1);

    // 3. Search for the indexed document (GET /v1/search/documents?q=Logistics) -> 200 OK
    const searchRes = await request(app.getHttpServer())
      .get('/v1/search/documents?q=Logistics')
      .set('X-User-Id', 'user-supply')
      .set('X-Authenticated-Username', 'user-supply')
      .set('X-Search-Role', 'search:read')
      .set('X-Correlation-ID', 'corr-search-501')
      .expect(200);

    expect(searchRes.body.items.some((item: { documentId: number }) => item.documentId === 501)).toBe(
      true,
    );

    // 4. Concurrency version conflict check: incoming lower version than indexed -> 409 Conflict
    // First update document to version 3
    await request(app.getHttpServer())
      .put('/v1/search/index/documents/501')
      .send({ ...newDoc, sourceVersion: 3 })
      .expect(204);

    // Then try to send older version 2 -> 409 Conflict
    const conflictRes = await request(app.getHttpServer())
      .put('/v1/search/index/documents/501')
      .send({ ...newDoc, sourceVersion: 2 })
      .expect(409);

    expect(conflictRes.body).toHaveProperty('status', 409);
    expect(conflictRes.body).toHaveProperty('code', 'CONFLICT');

    // 5. Delete indexed document (DELETE /v1/search/index/documents/501?sourceVersion=4) -> 204 No Content
    await request(app.getHttpServer())
      .delete('/v1/search/index/documents/501?sourceVersion=4')
      .set('X-Correlation-ID', 'corr-del-501')
      .expect(204);

    // 6. Verify document is tombstoned and no longer searchable
    const searchAfterDelete = await request(app.getHttpServer())
      .get('/v1/search/documents?q=Logistics')
      .set('X-User-Id', 'user-supply')
      .set('X-Authenticated-Username', 'user-supply')
      .set('X-Search-Role', 'search:read')
      .expect(200);

    expect(
      searchAfterDelete.body.items.some(
        (item: { documentId: number }) => item.documentId === 501,
      ),
    ).toBe(false);
  });

  // US-07 OpenAPI Contract routes
  it('/v1/search/documents (GET) compliant with US-07 contract', async () => {
    const response = await request(app.getHttpServer())
      .get('/v1/search/documents?q=invoice&page=1&pageSize=20')
      .set('X-User-Id', 'user-1')
      .set('X-Authenticated-Username', 'user-1')
      .set('X-Search-Role', 'search:read')
      .set('X-Correlation-ID', 'corr-test-001')
      .expect(200);

    expect(response.headers['x-correlation-id']).toBe('corr-test-001');
    expect(response.body).toHaveProperty('items');
    expect(response.body).toHaveProperty('pagination');
    expect(response.body.pagination).toHaveProperty('page', 1);
    expect(response.body.pagination).toHaveProperty('pageSize', 20);
    expect(response.body.pagination).toHaveProperty('totalItems');
    expect(response.body.pagination).toHaveProperty('totalPages');
    expect(Array.isArray(response.body.items)).toBe(true);
    if (response.body.items.length > 0) {
      expect(response.body.items[0]).toHaveProperty('updatedAt');
      expect(response.body.items[0].updatedAt).toBe('2026-01-15T10:00:00Z');
    }
  });

  it('/v1/search/documents (GET) with ordering=title orders items by title alphabetically', async () => {
    const response = await request(app.getHttpServer())
      .get('/v1/search/documents?ordering=title&pageSize=20')
      .set('X-User-Id', 'user-1')
      .set('X-Authenticated-Username', 'user-1')
      .set('X-Search-Role', 'search:read')
      .expect(200);

    expect(response.body).toHaveProperty('items');
    const titles = response.body.items.map((i: { title: string }) => i.title);
    const sortedTitles = [...titles].sort((a, b) => a.localeCompare(b));
    expect(titles).toEqual(sortedTitles);
  });

  it('/v1/search/documents (GET) defaults to pageSize=20 when pageSize is omitted', async () => {
    const response = await request(app.getHttpServer())
      .get('/v1/search/documents?q=invoice')
      .set('X-User-Id', 'user-1')
      .set('X-Authenticated-Username', 'user-1')
      .set('X-Search-Role', 'search:read')
      .expect(200);

    expect(response.body.pagination).toHaveProperty('pageSize', 20);
  });

  it('/v1/search/documents/suggestions (GET) compliant with US-07 contract', async () => {
    const response = await request(app.getHttpServer())
      .get('/v1/search/documents/suggestions?q=inv&limit=5')
      .set('X-User-Id', 'user-1')
      .set('X-Authenticated-Username', 'user-1')
      .set('X-Search-Role', 'search:read')
      .set('X-Correlation-ID', 'corr-test-002')
      .expect(200);

    expect(response.headers['x-correlation-id']).toBe('corr-test-002');
    expect(response.body).toHaveProperty('items');
    expect(Array.isArray(response.body.items)).toBe(true);
    if (response.body.items.length > 0) {
      expect(response.body.items[0]).toHaveProperty('text');
      expect(response.body.items[0]).toHaveProperty('score');
      expect(response.body.items[0]).toHaveProperty('type');
    }
  });

  it('/v1/search/documents/:documentId/similar (GET) returns similar documents excluding source', async () => {
    const response = await request(app.getHttpServer())
      .get('/v1/search/documents/1/similar')
      .set('X-User-Id', 'user-1')
      .set('X-Authenticated-Username', 'user-1')
      .set('X-Search-Role', 'search:read')
      .expect(200);

    expect(response.body).toHaveProperty('items');
    expect(response.body).toHaveProperty('pagination');
    expect(
      response.body.items.some(
        (item: { documentId: number }) => item.documentId === 1,
      ),
    ).toBe(false);
  });

  it('/v1/search/documents/:documentId/similar (GET) returns 404 when document not found', async () => {
    await request(app.getHttpServer())
      .get('/v1/search/documents/99999/similar')
      .set('X-User-Id', 'user-1')
      .set('X-Authenticated-Username', 'user-1')
      .set('X-Search-Role', 'search:read')
      .expect(404);
  });

  it('/v1/search/documents (GET) filters by document-level authorization', async () => {
    const authorizedRes = await request(app.getHttpServer())
      .get('/v1/search/documents?q=Invoice')
      .set('X-User-Id', 'user-1')
      .set('X-Authenticated-Username', 'user-1')
      .set('X-Search-Role', 'search:read')
      .expect(200);

    expect(
      authorizedRes.body.items.some(
        (item: { documentId: number }) => item.documentId === 1,
      ),
    ).toBe(true);

    const unauthorizedRes = await request(app.getHttpServer())
      .get('/v1/search/documents?q=Invoice')
      .set('X-User-Id', 'unauthorized-user')
      .set('X-Authenticated-Username', 'unauthorized-user')
      .set('X-Search-Role', 'search:read')
      .expect(200);

    expect(
      unauthorizedRes.body.items.some(
        (item: { documentId: number }) => item.documentId === 1,
      ),
    ).toBe(false);
  });

  // Backward compatibility routes
  it('/api/v1/search (GET) returns search result envelope with pagination', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/search?q=invoice')
      .set('X-User-Id', 'user-1')
      .set('X-Authenticated-Username', 'user-1')
      .set('X-Search-Role', 'search:read')
      .expect(200);

    expect(response.body).toHaveProperty('items');
    expect(response.body).toHaveProperty('pagination');
    expect(response.body.pagination).toHaveProperty('page', 1);
    expect(response.body.pagination).toHaveProperty('limit', 10);
    expect(Array.isArray(response.body.items)).toBe(true);
  });

  it('/api/v1/search (GET) with explicit pageSize=20 respects the requested pageSize', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/search?q=invoice&pageSize=20')
      .set('X-User-Id', 'user-1')
      .set('X-Authenticated-Username', 'user-1')
      .set('X-Search-Role', 'search:read')
      .expect(200);

    expect(response.body).toHaveProperty('pagination');
    expect(response.body.pagination).toHaveProperty('pageSize', 20);
    expect(response.body.pagination).toHaveProperty('limit', 20);
  });

  it('/api/v1/search (GET) with filters (documentTypeId, from, to)', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/search?documentTypeId=1&from=2026-01-01&to=2026-12-31')
      .set('X-User-Id', 'user-1')
      .set('X-Authenticated-Username', 'user-1')
      .set('X-Search-Role', 'search:read')
      .expect(200);

    expect(response.body).toHaveProperty('items');
    expect(response.body).toHaveProperty('pagination');
  });

  it('/api/v1/suggest (GET) returns suggestions list', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/suggest?q=inv&limit=5')
      .set('X-User-Id', 'user-1')
      .set('X-Authenticated-Username', 'user-1')
      .set('X-Search-Role', 'search:read')
      .expect(200);

    expect(response.body).toHaveProperty('items');
    expect(Array.isArray(response.body.items)).toBe(true);
  });

  it('/api/v1/suggest (GET) with empty query returns empty items list', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/suggest?q=')
      .set('X-User-Id', 'user-1')
      .set('X-Authenticated-Username', 'user-1')
      .set('X-Search-Role', 'search:read')
      .expect(200);

    expect(response.body).toEqual({ items: [] });
  });

  // ========================================================
  // US-24: Search Feature Coverage & Document Access Controls
  // ========================================================

  describe('US-24: Search Feature Coverage and Document-Level Access Controls', () => {
    const authHeaders = (userId: string, role = 'search:read') => ({
      'X-User-Id': userId,
      'X-Authenticated-Username': userId,
      'X-Search-Role': role,
    });

    it('rejects requests without Kong identity headers (401) or required role (403)', async () => {
      await request(app.getHttpServer())
        .get('/v1/search/documents?q=cutover')
        .expect(401);

      await request(app.getHttpServer())
        .get('/v1/search/documents?q=cutover')
        .set('X-User-Id', 'alice')
        .set('X-Authenticated-Username', 'bob')
        .set('X-Search-Role', 'search:read')
        .expect(401);

      await request(app.getHttpServer())
        .get('/v1/search/documents?q=cutover')
        .set(authHeaders('alice', 'ocr:read'))
        .expect(403);
    });

    it('verifies filters, pagination, sorting, suggestions, and document visibility isolation', async () => {
      const docs = [
        {
          id: 9101,
          payload: {
            sourceVersion: 1,
            title: 'Alpha Cutover Invoice 2026',
            content: 'Cutover verification fiscal statement for alpha vendor.',
            updatedAt: '2026-04-01T10:00:00Z',
            ownerId: 'alice',
            permissions: { viewUserIds: ['alice', 'bob'], viewGroupIds: [] },
            correspondentId: 31,
            documentTypeId: 11,
            tagIds: [101, 102],
            created: '2026-02-10',
          },
        },
        {
          id: 9102,
          payload: {
            sourceVersion: 1,
            title: 'Zeta Cutover Contract 2026',
            content: 'Cutover verification service agreement for zeta vendor.',
            updatedAt: '2026-04-02T10:00:00Z',
            ownerId: 'alice',
            permissions: { viewUserIds: ['alice'], viewGroupIds: [] },
            correspondentId: 32,
            documentTypeId: 12,
            tagIds: [101, 103],
            created: '2026-03-20',
          },
        },
      ];

      for (const doc of docs) {
        await request(app.getHttpServer())
          .put(`/v1/search/index/documents/${doc.id}`)
          .send(doc.payload)
          .expect(204);
      }

      // 1. Visibility: alice sees both, bob sees only 9101, charlie sees neither
      const aliceRes = await request(app.getHttpServer())
        .get('/v1/search/documents?q=Cutover&ordering=title')
        .set(authHeaders('alice'))
        .expect(200);
      expect(aliceRes.body.items.map((i: { documentId: number }) => i.documentId)).toEqual([
        9101, 9102,
      ]);

      const bobRes = await request(app.getHttpServer())
        .get('/v1/search/documents?q=Cutover')
        .set(authHeaders('bob'))
        .expect(200);
      expect(bobRes.body.items.map((i: { documentId: number }) => i.documentId)).toEqual([
        9101,
      ]);

      const charlieRes = await request(app.getHttpServer())
        .get('/v1/search/documents?q=Cutover')
        .set(authHeaders('charlie'))
        .expect(200);
      expect(charlieRes.body.items).toEqual([]);

      // 2. Sorting by created descending (newest first)
      const createdSortRes = await request(app.getHttpServer())
        .get('/v1/search/documents?q=Cutover&ordering=created')
        .set(authHeaders('alice'))
        .expect(200);
      expect(createdSortRes.body.items.map((i: { documentId: number }) => i.documentId)).toEqual([
        9102, 9101,
      ]);

      // 3. Combined filters (correspondentId, documentTypeId, tagIds, createdAfter, createdBefore)
      const filteredRes = await request(app.getHttpServer())
        .get(
          '/v1/search/documents?q=Cutover&correspondentId=31&documentTypeId=11&tagIds=101&tagIds=102&createdAfter=2026-02-01&createdBefore=2026-02-28',
        )
        .set(authHeaders('alice'))
        .expect(200);
      expect(filteredRes.body.items.map((i: { documentId: number }) => i.documentId)).toEqual([
        9101,
      ]);

      // 4. Pagination (page 1 and page 2 with pageSize=1)
      const page1 = await request(app.getHttpServer())
        .get('/v1/search/documents?q=Cutover&ordering=title&page=1&pageSize=1')
        .set(authHeaders('alice'))
        .expect(200);
      expect(page1.body.items).toHaveLength(1);
      expect(page1.body.items[0].documentId).toBe(9101);
      expect(page1.body.pagination).toMatchObject({
        page: 1,
        pageSize: 1,
        totalItems: 2,
        totalPages: 2,
      });

      const page2 = await request(app.getHttpServer())
        .get('/v1/search/documents?q=Cutover&ordering=title&page=2&pageSize=1')
        .set(authHeaders('alice'))
        .expect(200);
      expect(page2.body.items).toHaveLength(1);
      expect(page2.body.items[0].documentId).toBe(9102);

      // 5. Suggestions respect document visibility
      const aliceSuggest = await request(app.getHttpServer())
        .get('/v1/search/documents/suggestions?q=Zeta&limit=5')
        .set(authHeaders('alice'))
        .expect(200);
      expect(aliceSuggest.body.items.length).toBeGreaterThan(0);

      const charlieSuggest = await request(app.getHttpServer())
        .get('/v1/search/documents/suggestions?q=Zeta&limit=5')
        .set(authHeaders('charlie'))
        .expect(200);
      expect(charlieSuggest.body.items).toEqual([]);

      // 6. Similar documents fail closed (404) for unauthorized users
      await request(app.getHttpServer())
        .get('/v1/search/documents/9102/similar')
        .set(authHeaders('charlie'))
        .expect(404);
    });
  });

  // ========================================================
  // US-11.6: Correlation ID & Externalized Configuration
  // ========================================================

  it('US-11.6: auto-generates X-Correlation-ID when header is not provided by client', async () => {
    const response = await request(app.getHttpServer())
      .get('/health/live')
      .expect(200);

    expect(response.headers['x-correlation-id']).toBeDefined();
    expect(response.headers['x-correlation-id']).toMatch(
      /^corr-[0-9a-f-]{36}$/,
    );
  });

  it('US-11.6: preserves and echoes caller-provided X-Correlation-ID', async () => {
    const customCorrelationId = 'corr-client-tracing-id-777888';
    const response = await request(app.getHttpServer())
      .get('/health/live')
      .set('X-Correlation-ID', customCorrelationId)
      .expect(200);

    expect(response.headers['x-correlation-id']).toBe(customCorrelationId);
  });

  it('US-11.6: propagates Correlation ID in Problem Details exception responses', async () => {
    const customCorrelationId = 'corr-error-trace-555';
    const response = await request(app.getHttpServer())
      .get('/v1/search/index/documents/9999999')
      .set('X-Correlation-ID', customCorrelationId)
      .expect(404);

    expect(response.headers['x-correlation-id']).toBe(customCorrelationId);
    expect(response.body).toHaveProperty('correlationId', customCorrelationId);
    expect(response.body).toHaveProperty('code', 'NOT_FOUND');
  });
});
