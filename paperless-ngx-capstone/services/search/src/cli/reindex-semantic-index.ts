import { ConfigService } from '@nestjs/config';
import { Client } from '@elastic/elasticsearch';
import { LocalTransformersEmbeddingAdapter } from '../infrastructure/embeddings/local-transformers-embedding.adapter';
import { SEMANTIC_INDEX_MAPPING } from '../infrastructure/search-engine/semantic-index.mapping';

interface LegacyDocument {
  documentId: number;
  sourceVersion?: number;
  title?: string;
  content?: string;
  isDeleted?: boolean;
}

async function main(): Promise<void> {
  const sourceIndex = process.env.ELASTICSEARCH_REINDEX_SOURCE_INDEX;
  const targetIndex = process.env.ELASTICSEARCH_INDEX;
  const modelId =
    process.env.SEARCH_EMBEDDING_MODEL || 'Xenova/multilingual-e5-small';
  const cacheDirectory =
    process.env.SEARCH_MODEL_CACHE_DIR || '/home/node/.cache/huggingface';

  if (!sourceIndex || !targetIndex || sourceIndex === targetIndex) {
    throw new Error('Set distinct ELASTICSEARCH_REINDEX_SOURCE_INDEX and ELASTICSEARCH_INDEX values.');
  }

  const node = process.env.ELASTICSEARCH_NODE;
  if (!node) throw new Error('ELASTICSEARCH_NODE is required.');

  const client = new Client({
    node,
    auth: {
      username: process.env.ELASTICSEARCH_USERNAME || 'elastic',
      password: process.env.ELASTICSEARCH_PASSWORD || '',
    },
  });

  let scrollId: string | undefined;
  try {
    const model = new LocalTransformersEmbeddingAdapter(
      new ConfigService({
        searchEmbeddingModel: modelId,
        searchModelCacheDir: cacheDirectory,
      }),
    );

    const targetExists = await client.indices.exists({ index: targetIndex });
    if (targetExists) {
      const targetMapping = await client.indices.getMapping({ index: targetIndex });
      const metadata = targetMapping[targetIndex]?.mappings?._meta as
        | Record<string, unknown>
        | undefined;
      if (
        metadata?.semanticSearchSchemaVersion !== 2 ||
        metadata?.embeddingModel !== modelId
      ) {
        throw new Error(
          'The target index already exists with a different schema/model. Choose a fresh versioned index.',
        );
      }
      if (metadata?.semanticMigrationComplete === true) {
        console.info(JSON.stringify({ status: 'already_migrated', targetIndex }));
        return;
      }
    } else {
      await client.indices.create({
        index: targetIndex,
        ...SEMANTIC_INDEX_MAPPING,
        mappings: {
          ...SEMANTIC_INDEX_MAPPING.mappings,
          _meta: {
            ...SEMANTIC_INDEX_MAPPING.mappings._meta,
            embeddingModel: modelId,
            semanticMigrationComplete: false,
          },
        },
      });
    }

    const sourceExists = await client.indices.exists({ index: sourceIndex });
    if (!sourceExists) {
      await markMigrationComplete(client, targetIndex, modelId);
      console.info(JSON.stringify({ status: 'created_empty_index', targetIndex }));
      return;
    }

    let response = await client.search<LegacyDocument>({
      index: sourceIndex,
      size: 50,
      scroll: '2m',
      sort: ['_doc'],
      query: { match_all: {} },
    });
    scrollId = response._scroll_id;
    let migrated = 0;

    while (response.hits.hits.length > 0) {
      const operations: Array<Record<string, unknown>> = [];
      for (const hit of response.hits.hits) {
        const source = hit._source;
        if (!source?.documentId) continue;
        const document: Record<string, unknown> = { ...source };
        if (!source.isDeleted) {
          document.semanticChunks = await model.embedDocument(
            source.title || '',
            source.content || '',
          );
        } else {
          document.semanticChunks = [];
        }
        operations.push({ index: { _index: targetIndex, _id: hit._id } });
        operations.push(document);
      }

      if (operations.length > 0) {
        const bulk = await client.bulk({ operations, refresh: false });
        if (bulk.errors) {
          const failedCount = bulk.items.filter((item) => item.index?.error).length;
          throw new Error(`Semantic backfill failed for ${failedCount} documents.`);
        }
        migrated += operations.length / 2;
        console.info(JSON.stringify({ status: 'progress', migrated }));
      }

      if (!scrollId) break;
      response = await client.scroll({ scroll_id: scrollId, scroll: '2m' });
      scrollId = response._scroll_id;
    }

    await client.indices.refresh({ index: targetIndex });
    await markMigrationComplete(client, targetIndex, modelId);
    console.info(JSON.stringify({ status: 'complete', migrated, targetIndex, modelId }));
  } finally {
    if (scrollId) {
      await client.clearScroll({ scroll_id: scrollId }).catch(() => undefined);
    }
    await client.close();
  }
}

async function markMigrationComplete(
  client: Client,
  targetIndex: string,
  modelId: string,
): Promise<void> {
  await client.indices.putMapping({
    index: targetIndex,
    _meta: {
      semanticSearchSchemaVersion: 2,
      embeddingDimensions: 384,
      embeddingModel: modelId,
      semanticMigrationComplete: true,
    },
  });
}

main().catch((error: unknown) => {
  const failureType = error instanceof Error ? error.name : 'UnknownError';
  console.error(JSON.stringify({ status: 'failed', failureType }));
  process.exitCode = 1;
});
