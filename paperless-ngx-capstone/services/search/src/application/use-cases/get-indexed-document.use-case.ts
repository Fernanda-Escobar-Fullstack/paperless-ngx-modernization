import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  SEARCH_ENGINE_PORT,
  SearchEnginePort,
} from '../interfaces/search-engine.port';
import { IndexedDocument } from '../../domain/entities/indexed-document.entity';

@Injectable()
export class GetIndexedDocumentUseCase {
  constructor(
    @Inject(SEARCH_ENGINE_PORT)
    private readonly searchEngine: SearchEnginePort,
  ) {}

  async execute(documentId: number): Promise<IndexedDocument> {
    const doc = await this.searchEngine.getDocument(documentId);
    if (!doc || doc.isDeleted) {
      throw new NotFoundException(
        `Document ${documentId} not found in search index`,
      );
    }
    return doc;
  }
}

