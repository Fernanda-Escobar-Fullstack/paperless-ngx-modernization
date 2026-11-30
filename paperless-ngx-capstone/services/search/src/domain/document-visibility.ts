import { IndexedDocument } from './entities/indexed-document.entity';

export interface DocumentViewer {
  userId?: string;
  groups?: string[];
}

export function canViewDocument(
  document: IndexedDocument,
  viewer?: DocumentViewer,
): boolean {
  if (document.isDeleted || !viewer?.userId) return false;

  const viewUsers = document.permissions?.viewUserIds ?? [];
  const viewGroups = document.permissions?.viewGroupIds ?? [];
  const groups = viewer.groups ?? [];
  const isRestricted = Boolean(document.ownerId || viewUsers.length || viewGroups.length);

  if (!isRestricted) return true;
  if (document.ownerId === viewer.userId || viewUsers.includes(viewer.userId)) {
    return true;
  }
  return groups.some((group) => viewGroups.includes(group));
}
