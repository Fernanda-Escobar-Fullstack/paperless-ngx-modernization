import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { env, pipeline } from '@huggingface/transformers';
import {
  EmbeddedPassage,
  TextEmbeddingPort,
} from '../../application/interfaces/text-embedding.port';

type FeatureExtractor = (
  input: string | string[],
  options?: { pooling?: 'mean'; normalize?: boolean },
) => Promise<{ data: ArrayLike<number>; dims: number[] }>;

const EMBEDDING_DIMENSIONS = 384;
const MAX_CHUNK_CHARACTERS = 1_400;
const CHUNK_OVERLAP_CHARACTERS = 180;
const MAX_SEMANTIC_CHUNKS = 256;

@Injectable()
export class LocalTransformersEmbeddingAdapter implements TextEmbeddingPort {
  private readonly logger = new Logger(LocalTransformersEmbeddingAdapter.name);
  private extractorPromise: Promise<FeatureExtractor> | null = null;
  private readonly modelId: string;
  private readonly cacheDirectory: string;

  constructor(private readonly config: ConfigService) {
    this.modelId =
      this.config.get<string>('searchEmbeddingModel') ||
      'Xenova/multilingual-e5-small';
    this.cacheDirectory =
      this.config.get<string>('searchModelCacheDir') || '/tmp/search-model-cache';
  }

  async embedQuery(text: string): Promise<number[]> {
    const [vector] = await this.embedTexts([`query: ${text.trim()}`]);
    return vector;
  }

  async embedDocument(
    title: string,
    content: string,
  ): Promise<EmbeddedPassage[]> {
    const source = [title.trim(), content.trim()].filter(Boolean).join('\n\n');
    const allChunks = this.chunkText(source);
    const chunks = this.limitChunks(allChunks);
    if (chunks.length < allChunks.length) {
      this.logger.warn(
        `Semantic passage limit reached; embedding ${chunks.length} of ${allChunks.length} passages.`,
      );
    }
    const vectors: EmbeddedPassage[] = [];

    for (let offset = 0; offset < chunks.length; offset += 4) {
      const batch = chunks.slice(offset, offset + 4);
      const embeddings = await this.embedTexts(
        batch.map((text) => `passage: ${text}`),
      );
      batch.forEach((text, index) => {
        vectors.push({ text, vector: embeddings[index], ordinal: offset + index });
      });
    }

    return vectors;
  }

  private async embedTexts(texts: string[]): Promise<number[][]> {
    const extractor = await this.getExtractor();
    const output = await extractor(texts, { pooling: 'mean', normalize: true });
    const dimensions = output.dims[output.dims.length - 1];
    if (dimensions !== EMBEDDING_DIMENSIONS || output.data.length !== texts.length * dimensions) {
      throw new Error('The configured embedding model returned an unexpected vector shape.');
    }

    const values = Array.from(output.data);
    return texts.map((_, index) => {
      const start = index * dimensions;
      return values.slice(start, start + dimensions);
    });
  }

  private getExtractor(): Promise<FeatureExtractor> {
    if (!this.extractorPromise) {
      this.extractorPromise = this.loadExtractor();
    }
    return this.extractorPromise;
  }

  private async loadExtractor(): Promise<FeatureExtractor> {
    env.cacheDir = this.cacheDirectory;
    env.useBrowserCache = false;
    this.logger.log(`Loading local text embedding model '${this.modelId}'.`);

    try {
      const extractor = await pipeline('feature-extraction', this.modelId, {
        dtype: 'q8',
        device: 'cpu',
      });
      this.logger.log('Local text embedding model is ready.');
      return extractor as FeatureExtractor;
    } catch (error) {
      this.extractorPromise = null;
      const failureType = error instanceof Error ? error.name : 'UnknownError';
      this.logger.error(`Could not load local embedding model (${failureType}).`);
      throw error;
    }
  }

  private chunkText(text: string): string[] {
    const normalized = text.replace(/\s+/g, ' ').trim();
    if (!normalized) return [];

    const chunks: string[] = [];
    let start = 0;
    while (start < normalized.length) {
      let end = Math.min(start + MAX_CHUNK_CHARACTERS, normalized.length);
      if (end < normalized.length) {
        const boundary = normalized.lastIndexOf(' ', end);
        if (boundary > start + MAX_CHUNK_CHARACTERS * 0.7) end = boundary;
      }

      const chunk = normalized.slice(start, end).trim();
      if (chunk) chunks.push(chunk);
      if (end >= normalized.length) break;
      start = Math.max(start + 1, end - CHUNK_OVERLAP_CHARACTERS);
    }
    return chunks;
  }

  private limitChunks(chunks: string[]): string[] {
    if (chunks.length <= MAX_SEMANTIC_CHUNKS) return chunks;

    // Sample across the full document so long files retain semantic coverage
    // from their beginning, middle, and end without creating huge ES documents.
    const lastIndex = chunks.length - 1;
    return Array.from({ length: MAX_SEMANTIC_CHUNKS }, (_, index) => {
      const sourceIndex = Math.round(
        (index * lastIndex) / (MAX_SEMANTIC_CHUNKS - 1),
      );
      return chunks[sourceIndex];
    });
  }
}
