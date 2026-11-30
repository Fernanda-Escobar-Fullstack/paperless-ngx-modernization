import type {
  IndicesIndexSettings,
  MappingTypeMapping,
} from '@elastic/elasticsearch/lib/api/types';

export const SEMANTIC_INDEX_MAPPING: {
  settings: IndicesIndexSettings;
  mappings: MappingTypeMapping;
} = {
  settings: {
    analysis: {
      tokenizer: {
        prefix_edge_ngram: {
          type: 'edge_ngram',
          min_gram: 2,
          max_gram: 30,
          token_chars: ['letter', 'digit'],
        },
      },
      analyzer: {
        prefix_index: {
          type: 'custom',
          tokenizer: 'prefix_edge_ngram',
          filter: ['lowercase', 'asciifolding'],
        },
        prefix_search: {
          type: 'custom',
          tokenizer: 'standard',
          filter: ['lowercase', 'asciifolding'],
        },
      },
    },
  },
  mappings: {
    _meta: {
      semanticSearchSchemaVersion: 2,
      embeddingDimensions: 384,
    },
    properties: {
      documentId: { type: 'long' },
      sourceVersion: { type: 'long' },
      title: {
        type: 'text',
        fields: {
          keyword: { type: 'keyword', ignore_above: 256 },
          prefix: {
            type: 'text',
            analyzer: 'prefix_index',
            search_analyzer: 'prefix_search',
          },
        },
      },
      content: {
        type: 'text',
        fields: {
          prefix: {
            type: 'text',
            analyzer: 'prefix_index',
            search_analyzer: 'prefix_search',
          },
        },
      },
      updatedAt: { type: 'date' },
      created: { type: 'date', format: 'strict_date_optional_time||yyyy-MM-dd' },
      ownerId: { type: 'keyword' },
      viewUserIds: { type: 'keyword' },
      viewGroupIds: { type: 'keyword' },
      permissions: {
        properties: {
          viewUserIds: { type: 'keyword' },
          viewGroupIds: { type: 'keyword' },
        },
      },
      correspondentId: { type: 'long' },
      documentTypeId: { type: 'long' },
      tagIds: { type: 'long' },
      isDeleted: { type: 'boolean' },
      metadata: { type: 'object', enabled: false },
      semanticChunks: {
        type: 'nested',
        properties: {
          ordinal: { type: 'integer' },
          text: { type: 'text', index: false },
          vector: {
            type: 'dense_vector',
            dims: 384,
            index: true,
            similarity: 'cosine',
          },
        },
      },
    },
  },
};
