import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { TEXT_EMBEDDING_PORT } from '../src/application/interfaces/text-embedding.port';
import { ProblemDetailsExceptionFilter } from '../src/presentation/filters/problem-details-exception.filter';
import { CloudEventTypes } from '../src/domain/events/cloud-event.entity';

describe('Document Processing Events Integration (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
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

  afterAll(async () => {
    await app.close();
  });

  describe('US-11.5: OCR Processing Events Integration', () => {
    const testDocId = Math.floor(Math.random() * 80000) + 10000;
    const ocrEvent = {
      specversion: '1.0',
      type: CloudEventTypes.OCR_JOB_COMPLETED,
      source: '/services/ocr',
      id: `evt-e2e-ocr-${testDocId}-${Date.now()}`,
      time: '2026-10-12T19:50:18Z',
      datacontenttype: 'application/json',
      traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
      data: {
        job_id: `job-ocr-${testDocId}`,
        document_id: testDocId,
        status: 'SUCCESS',
        archive_file_path: `/media/archive/2026/10/comprobante_fiscal_${testDocId}.pdf`,
        extracted_text:
          'COMPROBANTE FISCAL TRIBUTARIO NACIONAL - SERVICIO ELECTRICO REGIONAL',
        page_count: 2,
        processing_time_ms: 14200,
        sha256_checksum: `checksum-${testDocId}-abc`,
        source_version: 1,
      },
    };

    it('acknowledges OCR completed CloudEvent without mutating canonical search index', async () => {
      // 1. Post OCR completed event (canonical snapshots from Search ACL own index versions & permissions)
      const res = await request(app.getHttpServer())
        .post('/v1/search/events')
        .send(ocrEvent)
        .expect(200);

      expect(res.body).toHaveProperty('success', true);
      expect(res.body).toHaveProperty('processed', false);
      expect(res.body).toHaveProperty('reason', 'CANONICAL_SYNC_OWNS_INDEX');
      expect(res.body).toHaveProperty('eventId', ocrEvent.id);
      expect(res.body).toHaveProperty('eventType', ocrEvent.type);
    });

    it('detects duplicate events and enforces idempotency', async () => {
      // Re-send the exact same OCR event
      const res = await request(app.getHttpServer())
        .post('/v1/search/events')
        .send(ocrEvent)
        .expect(200);

      expect(res.body).toHaveProperty('success', true);
      expect(res.body).toHaveProperty('processed', false);
      expect(res.body).toHaveProperty('reason', 'DUPLICATE_EVENT');
    });
  });

  describe('US-11.5: Document Upserted & Deleted Domain Events', () => {
    const upsertDocId = Math.floor(Math.random() * 80000) + 20000;
    const upsertEvent = {
      specversion: '1.0',
      type: CloudEventTypes.DOCUMENT_UPSERTED,
      source: '/services/monolith/documents',
      id: `evt-e2e-upsert-${upsertDocId}-${Date.now()}`,
      time: '2026-10-12T19:50:20Z',
      datacontenttype: 'application/json',
      data: {
        document_id: upsertDocId,
        title: 'Planilla de Sueldos y Honorarios Octubre',
        content:
          'Auditoria de recursos humanos y compensaciones laborales del periodo.',
        correspondent_id: 15,
        document_type_id: 2,
        tags: [10, 25],
        owner_id: 4,
        permissions: {
          view_users: [4, 7],
          view_groups: [2],
        },
        sourceVersion: 1,
      },
    };

    it('consumes document.upserted.v1 event and indexes metadata and content', async () => {
      const res = await request(app.getHttpServer())
        .post('/v1/search/events')
        .send(upsertEvent)
        .expect(200);

      expect(res.body).toHaveProperty('success', true);
      expect(res.body).toHaveProperty('processed', true);

      // Verify searchable by authorized owner (user '4')
      const searchRes = await request(app.getHttpServer())
        .get('/v1/search/documents?q=compensaciones')
        .set('X-User-Id', '4')
        .set('X-Authenticated-Username', '4')
        .set('X-Search-Role', 'search:read')
        .expect(200);

      expect(
        searchRes.body.items.some(
          (item: { documentId: number }) => item.documentId === upsertDocId,
        ),
      ).toBe(true);

      // Verify hidden from unauthorized user ('999')
      const unauthorizedRes = await request(app.getHttpServer())
        .get('/v1/search/documents?q=compensaciones')
        .set('X-User-Id', '999')
        .set('X-Authenticated-Username', '999')
        .set('X-Search-Role', 'search:read')
        .expect(200);

      expect(
        unauthorizedRes.body.items.some(
          (item: { documentId: number }) => item.documentId === upsertDocId,
        ),
      ).toBe(false);
    });

    it('consumes document.deleted.v1 event and removes document from search results', async () => {
      const deleteEvent = {
        specversion: '1.0',
        type: CloudEventTypes.DOCUMENT_DELETED,
        source: '/services/monolith/documents',
        id: `evt-e2e-delete-${upsertDocId}-${Date.now()}`,
        time: '2026-10-12T19:55:00Z',
        data: {
          document_id: upsertDocId,
          sourceVersion: 2,
        },
      };

      const res = await request(app.getHttpServer())
        .post('/v1/search/events')
        .send(deleteEvent)
        .expect(200);

      expect(res.body).toHaveProperty('success', true);
      expect(res.body).toHaveProperty('processed', true);

      // Verify no longer returned in search
      const searchRes = await request(app.getHttpServer())
        .get('/v1/search/documents?q=compensaciones')
        .set('X-User-Id', '4')
        .set('X-Authenticated-Username', '4')
        .set('X-Search-Role', 'search:read')
        .expect(200);

      expect(
        searchRes.body.items.some(
          (item: { documentId: number }) => item.documentId === upsertDocId,
        ),
      ).toBe(false);
    });
  });

  describe('US-11.5: Event Validation & Event Backbone Publishing', () => {
    it('returns 400 Bad Request Problem Details on invalid specversion', async () => {
      const invalidEvent = {
        specversion: '2.0',
        type: CloudEventTypes.OCR_JOB_COMPLETED,
        source: '/test',
        id: `evt-invalid-${Date.now()}`,
        time: '2026-10-12T19:50:18Z',
        data: {},
      };

      const res = await request(app.getHttpServer())
        .post('/v1/search/events')
        .send(invalidEvent)
        .expect(400);

      expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
      expect(res.body).toHaveProperty('status', 400);
      expect(res.body).toHaveProperty('code', 'BAD_REQUEST');
    });

    it('publishes event to Redis Stream event backbone via /v1/search/events/publish', async () => {
      const publishEvent = {
        specversion: '1.0',
        type: CloudEventTypes.OCR_JOB_COMPLETED,
        source: '/services/ocr',
        id: `evt-publish-${Date.now()}`,
        time: new Date().toISOString(),
        data: {
          document_id: 999,
          job_id: 'job-999',
          status: 'SUCCESS',
        },
      };

      const res = await request(app.getHttpServer())
        .post('/v1/search/events/publish')
        .send(publishEvent)
        .expect(202);

      expect(res.body).toHaveProperty('messageId');
      expect(res.body).toHaveProperty('stream', 'paperless.ocr.jobs');
    });

    it('returns 400 Bad Request on empty or invalid event body to publish', async () => {
      await request(app.getHttpServer())
        .post('/v1/search/events/publish')
        .send({})
        .expect(400);
    });
  });
});
