import { describe, expect, it } from 'vitest'
import { buildSearchParams } from '../services/search'

describe('Parámetros del contrato Search', () => {
  it('envía la consulta, paginación y filtros definidos', () => {
    const params = buildSearchParams({
      query: '  factura  ', page: 2, pageSize: 10,
      documentTypeId: 3, correspondentId: 7,
      tagIds: [1, 4], createdAfter: '2026-01-01', createdBefore: '2026-09-30',
    })
    expect(params.get('q')).toBe('factura')
    expect(params.get('page')).toBe('2')
    expect(params.get('pageSize')).toBe('10')
    expect(params.getAll('tagIds')).toEqual(['1', '4'])
    expect(params.get('documentTypeId')).toBe('3')
    expect(params.get('correspondentId')).toBe('7')
    expect(params.get('createdAfter')).toBe('2026-01-01')
    expect(params.get('createdBefore')).toBe('2026-09-30')
  })
})
