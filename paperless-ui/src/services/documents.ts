import { config } from '../lib/config'
import type { Document, NamedItem, Paginated, PaperlessNamedResource } from '../types/document'
import { apiBlob, apiFetch } from './http'
import { demoCorrespondents, demoCustomFields, demoGet, demoInboxList, demoList, demoStoragePaths, demoTags, demoTypes, demoUpdate, demoDelete } from './demo'

const base = `${config.paperlessApi}/`

export async function listDocuments(page = 1, pageSize = 10, query = ''): Promise<Paginated<Document>> {
  if (config.demoMode) return demoList(page, pageSize, query)
  const params = new URLSearchParams({ page: String(page), page_size: String(pageSize), ordering: '-added' })
  if (query.trim()) params.set('query', query.trim())
  return apiFetch(`${base}documents/?${params}`)
}

export async function listInboxDocuments(page = 1, pageSize = 10, query = ''): Promise<Paginated<Document>> {
  if (config.demoMode) return demoInboxList(page, pageSize, query)
  const params = new URLSearchParams({ page: String(page), page_size: String(pageSize), ordering: '-added', is_in_inbox: 'true' })
  if (query.trim()) params.set('query', query.trim())
  return apiFetch(`${base}documents/?${params}`)
}

export async function getDocument(id: number): Promise<Document> {
  if (config.demoMode) return demoGet(id)
  // Paperless removes user_can_change from full_perms=true responses, while
  // the detail page needs the effective permission flag to enable editing.
  return apiFetch(`${base}documents/${id}/`)
}

export type EditableDocument = Pick<Document, 'title' | 'correspondent' | 'document_type' | 'tags'>

export async function updateDocument(id: number, changes: Partial<EditableDocument>): Promise<Document> {
  if (config.demoMode) return demoUpdate(id, changes)
  return apiFetch(`${base}documents/${id}/`, { method: 'PATCH', body: JSON.stringify(changes) })
}

export async function listNamedItems(resource: PaperlessNamedResource): Promise<NamedItem[]> {
  if (config.demoMode) {
    const demoResources: Record<PaperlessNamedResource, NamedItem[]> = {
      tags: demoTags,
      document_types: demoTypes,
      correspondents: demoCorrespondents,
      storage_paths: demoStoragePaths,
      custom_fields: demoCustomFields,
    }
    return demoResources[resource]
  }
  const items: NamedItem[] = []
  let page = 1
  let expectedCount = Number.POSITIVE_INFINITY
  while (items.length < expectedCount) {
    const data = await apiFetch<Paginated<NamedItem>>(`${base}${resource}/?page=${page}&page_size=100`)
    items.push(...data.results)
    expectedCount = data.count
    if (!data.next || data.results.length === 0) break
    page += 1
  }
  return items
}

export async function getPreview(id: number): Promise<Blob> {
  if (config.demoMode) throw new Error('La vista previa no está disponible en esta demostración.')
  return apiBlob(`${base}documents/${id}/preview/`)
}

export async function uploadDocument(file: File): Promise<string> {
  if (config.demoMode) throw new Error('La subida de archivos no está disponible en esta demostración.')
  const form = new FormData()
  form.append('document', file, file.name)
  form.append('from_webui', 'true')
  const result = await apiFetch<string | { task_id?: string }>(`${base}documents/post_document/`, {
    method: 'POST', body: form,
  })
  return typeof result === 'string' ? result : result.task_id || 'Solicitud recibida'
}

/** DELETE is supported by the Paperless REST resource; backend checks permissions. */
export async function deleteDocument(id: number): Promise<void> {
  if (config.demoMode) return demoDelete(id)
  return apiFetch<void>(`${base}documents/${id}/`, { method: 'DELETE' })
}
