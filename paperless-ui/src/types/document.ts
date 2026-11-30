/** Modelo basado en la API REST de Paperless incluida en el frontend Angular original. */
export interface Document {
  id: number
  title: string
  created?: string
  added?: string
  modified?: string
  correspondent?: number | null
  document_type?: number | null
  tags?: number[]
  content?: string
  original_file_name?: string
  mime_type?: string
  page_count?: number
  archive_serial_number?: number | null
  is_in_inbox?: boolean
  owner?: number | null
  notes?: unknown[]
  user_can_change?: boolean
}

export interface NamedItem {
  id: number
  name: string
  color?: string
}

export interface Paginated<T> {
  count: number
  next: string | null
  previous: string | null
  results: T[]
}

export type PaperlessNamedResource = 'tags' | 'document_types' | 'correspondents' | 'storage_paths' | 'custom_fields'

/** Contrato Search API: docs/api/contracts/search/v1/openapi.yaml */
export interface SearchHit {
  documentId: number
  title: string
  snippet?: string
  content?: string
  score?: number
  documentTypeId?: number | null
  correspondentId?: number | null
  tagIds?: number[]
  tags?: string[]
  createdAt?: string | null
  created?: string | null
  updatedAt?: string
}
export interface SearchResponse {
  items: SearchHit[]
  pagination: { page: number; limit?: number; pageSize?: number; total: number; totalPages: number }
}
export interface DocumentFilters {
  query: string
  page: number
  pageSize: number
  documentTypeId?: number
  correspondentId?: number
  tagIds: number[]
  createdAfter?: string
  createdBefore?: string
}
