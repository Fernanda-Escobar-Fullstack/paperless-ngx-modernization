export interface DocumentPermissions {
  viewUserIds: string[];
  viewGroupIds: string[];
}

export class IndexedDocument {
  constructor(
    public readonly documentId: number,
    public sourceVersion: number,
    public title: string,
    public content: string,
    public updatedAt: string,
    public permissions: DocumentPermissions,
    public ownerId?: string | null,
    public metadata?: Record<string, unknown>,
    public correspondentId?: number | null,
    public documentTypeId?: number | null,
    public tagIds?: number[],
    public created?: string | null,
    public isDeleted: boolean = false,
  ) {}
}

