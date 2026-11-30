import { DocumentPermissions } from './indexed-document.entity';

export class DocumentSearchResult {
  constructor(
    public readonly documentId: number,
    public readonly title: string,
    public readonly content: string,
    public readonly documentTypeId?: number,
    public readonly tagIds?: number[],
    public readonly created?: string,
    public readonly score?: number,
    public readonly highlights?: Record<string, string[]>,
    public readonly updatedAt?: string,
    public readonly correspondentId?: number | null,
    public readonly ownerId?: string | null,
    public readonly permissions?: DocumentPermissions,
  ) {}
}
