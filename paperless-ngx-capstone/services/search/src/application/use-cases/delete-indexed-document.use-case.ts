import { ConflictException, Inject, Injectable } from '@nestjs/common';
import {
  SEARCH_ENGINE_PORT,
  SearchEnginePort,
} from '../interfaces/search-engine.port';

@Injectable()
export class DeleteIndexedDocumentUseCase {
  constructor(
    @Inject(SEARCH_ENGINE_PORT)
    private readonly searchEngine: SearchEnginePort,
  ) {}

  async execute(documentId: number, sourceVersion: number): Promise<void> {
    const existing = await this.searchEngine.getDocument(documentId);

    if (existing) {
      if (existing.isDeleted && existing.sourceVersion === sourceVersion) {
        // Idempotent delete replay
        return;
      }

      if (sourceVersion < existing.sourceVersion) {
        throw new ConflictException(
          `Cannot delete document ${documentId}: incoming sourceVersion ${sourceVersion} must be greater than or equal to current version ${existing.sourceVersion}`,
        );
      }
    }

    await this.searchEngine.deleteDocument(documentId, sourceVersion);
  }
}

