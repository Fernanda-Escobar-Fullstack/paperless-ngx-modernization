export interface EmbeddedPassage {
  text: string;
  vector: number[];
  ordinal: number;
}

export interface TextEmbeddingPort {
  embedQuery(text: string): Promise<number[]>;
  embedDocument(title: string, content: string): Promise<EmbeddedPassage[]>;
}

export const TEXT_EMBEDDING_PORT = Symbol('TextEmbeddingPort');
