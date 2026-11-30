import { DocumentSearchResult } from '../../domain/entities/document-search-result.entity';
import { SuggestionItem } from '../../domain/entities/suggestion-item.entity';
import { IndexedDocument } from '../../domain/entities/indexed-document.entity';
import { IndexDocumentDto } from '../dto/index-document.dto';

export interface SearchFilters {
  documentTypeId?: number;
  correspondentId?: number;
  tagId?: number;
  tagIds?: number[];
  from?: string;
  to?: string;
  createdAfter?: string;
  createdBefore?: string;
  userId?: string;
  userGroupIds?: string[];
}

export interface SearchOptions {
  q?: string;
  filters?: SearchFilters;
  page?: number;
  limit?: number;
  ordering?: 'relevance' | 'created' | 'title';
}

export interface SearchResultEnvelope {
  items: DocumentSearchResult[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface SuggestOptions {
  q?: string;
  limit?: number;
  filters?: Pick<SearchFilters, 'userId' | 'userGroupIds'>;
}

export interface SuggestResultEnvelope {
  items: SuggestionItem[];
}

export interface SearchEnginePort {
  search(options: SearchOptions): Promise<SearchResultEnvelope>;
  suggest(options: SuggestOptions): Promise<SuggestResultEnvelope>;
  upsertDocument(documentId: number, doc: IndexDocumentDto): Promise<void>;
  deleteDocument(documentId: number, sourceVersion: number): Promise<void>;
  getDocument(documentId: number): Promise<IndexedDocument | null>;
  isHealthy(): Promise<boolean>;
}



export const SEARCH_ENGINE_PORT = Symbol('SearchEnginePort');
