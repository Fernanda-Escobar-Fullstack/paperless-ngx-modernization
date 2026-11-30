import { beforeEach, describe, expect, it, vi } from 'vitest'

const { config, fetchMock } = vi.hoisted(() => ({
  config: {
    demoMode: false,
    ocrBackend: 'microservice',
    searchBackend: 'microservice',
    paperlessApi: 'http://gateway/api',
    searchApi: 'http://gateway/v1/search',
  },
  fetchMock: vi.fn(),
}))
vi.mock('../lib/config', () => ({ config }))
vi.mock('../services/http', () => ({ apiFetch: fetchMock }))
import { buildLegacySearchParams, searchDocuments } from '../services/search'
import type { DocumentFilters } from '../types/document'

const filters: DocumentFilters = {
  query: '  Nebulosa  ', page: 2, pageSize: 10, documentTypeId: 3,
  correspondentId: 7, tagIds: [2, 4], createdAfter: '2026-01-01', createdBefore: '2026-11-21',
}

beforeEach(() => {
  config.searchBackend = 'microservice'
  fetchMock.mockReset()
})

describe('Branch by abstraction: rutas de búsqueda', () => {
  it('mantiene Search como ruta predeterminada y el contrato de respuesta original', async () => {
    const response = { items: [], pagination: { page: 2, total: 0, totalPages: 1 } }
    fetchMock.mockResolvedValue(response)
    expect(await searchDocuments(filters)).toBe(response)
    expect(fetchMock.mock.calls[0][0]).toContain('/v1/search/documents?q=Nebulosa')
    expect(fetchMock.mock.calls[0][0]).not.toContain('/api/documents/')
  })

  it('usa la API real de Paperless con los filtros y normaliza las respuestas', async () => {
    config.searchBackend = 'legacy'
    fetchMock.mockResolvedValue({
      count: 12, next: '/api/documents/?page=3', previous: '/api/documents/?page=1',
      results: [{
        id: 42, title: 'Contrato Nebulosa', content: 'Un documento de prueba',
        document_type: 3, correspondent: 7, tags: [2, 4], created: '2026-11-21',
      }],
    })
    const response = await searchDocuments(filters)
    const called = new URL(fetchMock.mock.calls[0][0])
    expect(called.pathname).toBe('/api/documents/')
    expect(called.searchParams.get('query')).toBe('Nebulosa')
    expect(called.searchParams.get('tags__id__all')).toBe('2,4')
    expect(called.searchParams.get('created__date__gte')).toBe('2026-01-01')
    expect(called.searchParams.get('created__date__lte')).toBe('2026-11-21')
    expect(response.items[0]).toMatchObject({
      documentId: 42, title: 'Contrato Nebulosa', tagIds: [2, 4],
      snippet: 'Un documento de prueba',
    })
    expect(response.pagination).toMatchObject({ page: 2, total: 12, totalPages: 2 })
  })

  it('no envía peticiones a ningún backend para consultas vacías', async () => {
    config.searchBackend = 'legacy'
    const result = await searchDocuments({ ...filters, query: '   ' })
    expect(result.items).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('envía filtros reconocidos por el legacy upstream', () => {
    const params = buildLegacySearchParams(filters)
    expect(params.get('query')).toBe('Nebulosa')
    expect(params.get('document_type__id')).toBe('3')
    expect(params.get('correspondent__id')).toBe('7')
    expect(params.get('page_size')).toBe('10')
  })
})
