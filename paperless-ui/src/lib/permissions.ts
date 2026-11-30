import { config } from './config'
import type { Document } from '../types/document'
import type { PaperlessAccess } from '../types/paperlessAccess'

// The backend remains the final authorization authority. Paperless exposes
// object change rights on document responses and global delete rights through
// ui_settings; it does not expose a user_can_delete document field.
export function mayEdit(document: Document) {
  return config.demoMode || document.user_can_change === true
}
export function mayDelete(document: Document, access?: PaperlessAccess) {
  if (config.demoMode) return true
  if (!access?.permissions.includes('delete_document')) return false
  return document.owner == null ||
    document.owner === access.user.id ||
    access.user.is_superuser
}
