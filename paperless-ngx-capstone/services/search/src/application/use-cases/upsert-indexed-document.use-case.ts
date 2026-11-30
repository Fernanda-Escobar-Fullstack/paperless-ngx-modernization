import { ConflictException, Inject, Injectable } from '@nestjs/common';
import {
  SEARCH_ENGINE_PORT,
  SearchEnginePort,
} from '../interfaces/search-engine.port';
import { IndexDocumentDto } from '../dto/index-document.dto';

@Injectable()
export class UpsertIndexedDocumentUseCase {
  constructor(
    @Inject(SEARCH_ENGINE_PORT)
    private readonly searchEngine: SearchEnginePort,
  ) {}

  async execute(documentId: number, dto: IndexDocumentDto): Promise<void> {
    const existing = await this.searchEngine.getDocument(documentId);

    if (existing) {
      if (existing.isDeleted) {
        if (dto.sourceVersion <= existing.sourceVersion) {
          throw new ConflictException(
            `Cannot resurrect document ${documentId}: incoming sourceVersion ${dto.sourceVersion} must be greater than tombstone version ${existing.sourceVersion}`,
          );
        }
      } else {
        if (dto.sourceVersion < existing.sourceVersion) {
          throw new ConflictException(
            `Incoming sourceVersion ${dto.sourceVersion} is lower than currently indexed version ${existing.sourceVersion} for document ${documentId}`,
          );
        }

        if (dto.sourceVersion === existing.sourceVersion) {
          const arraysEqual = (
            a?: (string | number)[],
            b?: (string | number)[],
          ) => {
            const arrA = a || [];
            const arrB = b || [];
            if (arrA.length !== arrB.length) return false;
            return arrA.every((val, idx) => val === arrB[idx]);
          };

          const isIdentical =
            existing.title === dto.title &&
            existing.content === dto.content &&
            (existing.ownerId || null) === (dto.ownerId || null) &&
            (existing.correspondentId || null) ===
              (dto.correspondentId || null) &&
            (existing.documentTypeId || null) ===
              (dto.documentTypeId || null) &&
            arraysEqual(existing.tagIds, dto.tagIds) &&
            arraysEqual(
              existing.permissions?.viewUserIds,
              dto.permissions?.viewUserIds,
            ) &&
            arraysEqual(
              existing.permissions?.viewGroupIds,
              dto.permissions?.viewGroupIds,
            ) &&
            JSON.stringify(existing.metadata || {}) ===
              JSON.stringify(dto.metadata || {});

          if (isIdentical) {
            return;
          }
          throw new ConflictException(
            `Version conflict for document ${documentId}: replaying version ${dto.sourceVersion} with conflicting payload is rejected`,
          );
        }
      }
    }

    await this.searchEngine.upsertDocument(documentId, dto);
  }
}

