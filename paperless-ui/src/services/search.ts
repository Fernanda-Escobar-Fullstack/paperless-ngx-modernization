import { config } from '../lib/config'
import type { Document, DocumentFilters, Paginated, SearchResponse } from '../types/document'
import { demoSearch } from './demo'
import { apiFetch } from './http'

export function buildSearchParams(filters: DocumentFilters): URLSearchParams {
  const params = new URLSearchParams({
    q: filters.query.trim(), page: String(filters.page), pageSize: String(filters.pageSize),
  })
  if (filters.documentTypeId) params.set('documentTypeId', String(filters.documentTypeId))
  if (filters.correspondentId) params.set('correspondentId', String(filters.correspondentId))
  for (const id of filters.tagIds) params.append('tagIds', String(id))
  if (filters.createdAfter) params.set('createdAfter', filters.createdAfter)
  if (filters.createdBefore) params.set('createdBefore', filters.createdBefore)
  return params
}

// Paperless native API exposes a different contract. This adapter normalizes it
// to SearchResponse so the UI does not depend on the active backend.
export function buildLegacySearchParams(filters: DocumentFilters): URLSearchParams {
  const params = new URLSearchParams({
    query: filters.query.trim(),
    page: String(filters.page),
    page_size: String(filters.pageSize),
  })
  if (filters.documentTypeId) params.set('document_type__id', String(filters.documentTypeId))
  if (filters.correspondentId) params.set('correspondent__id', String(filters.correspondentId))
  if (filters.tagIds.length) params.set('tags__id__all', filters.tagIds.join(','))
  if (filters.createdAfter) params.set('created__date__gte', filters.createdAfter)
  if (filters.createdBefore) params.set('created__date__lte', filters.createdBefore)
  return params
}

export async function searchLegacyDocuments(filters: DocumentFilters): Promise<SearchResponse> {
  const response = await apiFetch<Paginated<Document>>(
    `${config.paperlessApi}/documents/?${buildLegacySearchParams(filters)}`
  )
  return {
    items: response.results.map(doc => ({
      documentId: doc.id,
      title: doc.title,
      content: doc.content,
      snippet: doc.content?.slice(0, 240),
      documentTypeId: doc.document_type,
      correspondentId: doc.correspondent,
      tagIds: doc.tags,
      createdAt: doc.created,
    })),
    pagination: {
      page: filters.page,
      pageSize: filters.pageSize,
      total: response.count,
      totalPages: Math.max(1, Math.ceil(response.count / filters.pageSize)),
    },
  }
}

export async function searchDocuments(filters: DocumentFilters): Promise<SearchResponse> {
  if (!filters.query.trim()) return { items: [], pagination: { page: 1, total: 0, totalPages: 0 } }
  if (config.demoMode) return demoSearch(filters.query, filters.page, filters.pageSize, filters)
  if (config.searchBackend === 'legacy') return searchLegacyDocuments(filters)
  return apiFetch(`${config.searchApi}/documents?${buildSearchParams(filters)}`)
}
