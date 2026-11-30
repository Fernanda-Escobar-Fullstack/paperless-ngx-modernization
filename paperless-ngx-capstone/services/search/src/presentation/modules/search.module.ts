import { Module } from '@nestjs/common';
import { SearchController } from '../controllers/search.controller';
import { IndexManagementController } from '../controllers/index-management.controller';
import { EventsController } from '../controllers/events.controller';
import { SearchDocumentsUseCase } from '../../application/use-cases/search-documents.use-case';
import { GetSuggestionsUseCase } from '../../application/use-cases/get-suggestions.use-case';
import { GetSimilarDocumentsUseCase } from '../../application/use-cases/get-similar-documents.use-case';
import { UpsertIndexedDocumentUseCase } from '../../application/use-cases/upsert-indexed-document.use-case';
import { DeleteIndexedDocumentUseCase } from '../../application/use-cases/delete-indexed-document.use-case';
import { GetIndexedDocumentUseCase } from '../../application/use-cases/get-indexed-document.use-case';
import { ProcessDocumentEventUseCase } from '../../application/use-cases/process-document-event.use-case';
import { SEARCH_ENGINE_PORT } from '../../application/interfaces/search-engine.port';
import { EVENT_BUS_PORT } from '../../application/interfaces/event-bus.port';
import { ElasticsearchSearchEngineAdapter } from '../../infrastructure/search-engine/elasticsearch-search-engine.adapter';
import { RedisEventBusAdapter } from '../../infrastructure/messaging/redis-event-bus.adapter';
import { RedisStreamConsumerService } from '../../infrastructure/messaging/redis-stream-consumer.service';
import { TEXT_EMBEDDING_PORT } from '../../application/interfaces/text-embedding.port';
import { LocalTransformersEmbeddingAdapter } from '../../infrastructure/embeddings/local-transformers-embedding.adapter';

@Module({
  controllers: [SearchController, IndexManagementController, EventsController],
  providers: [
    SearchDocumentsUseCase,
    GetSuggestionsUseCase,
    GetSimilarDocumentsUseCase,
    UpsertIndexedDocumentUseCase,
    DeleteIndexedDocumentUseCase,
    GetIndexedDocumentUseCase,
    ProcessDocumentEventUseCase,
    {
      provide: SEARCH_ENGINE_PORT,
      useClass: ElasticsearchSearchEngineAdapter,
    },
    {
      provide: TEXT_EMBEDDING_PORT,
      useClass: LocalTransformersEmbeddingAdapter,
    },
    {
      provide: EVENT_BUS_PORT,
      useClass: RedisEventBusAdapter,
    },
    RedisStreamConsumerService,
  ],
  exports: [
    SearchDocumentsUseCase,
    GetSuggestionsUseCase,
    GetSimilarDocumentsUseCase,
    UpsertIndexedDocumentUseCase,
    DeleteIndexedDocumentUseCase,
    GetIndexedDocumentUseCase,
    ProcessDocumentEventUseCase,
    SEARCH_ENGINE_PORT,
    EVENT_BUS_PORT,
  ],
})
export class SearchModule {}
