import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockFetch } = vi.hoisted(() => ({ mockFetch: vi.fn() }))
vi.mock('../services/http', () => ({ apiFetch: mockFetch, apiBlob: vi.fn() }))
vi.mock('../lib/config', () => ({ config: { demoMode: false, paperlessApi: 'http://gateway/api' } }))

import { deleteDocument, getDocument, updateDocument } from '../services/documents'

beforeEach(() => mockFetch.mockReset())

describe('Acciones documentales US-18', () => {
  it('solicita el detalle con los permisos efectivos de Paperless', async () => {
    mockFetch.mockResolvedValue({ id: 7, title: 'Documento', user_can_change: true })
    const document = await getDocument(7)
    expect(document.user_can_change).toBe(true)
    expect(mockFetch).toHaveBeenCalledWith('http://gateway/api/documents/7/')
  })

  it('actualiza únicamente los campos editables con PATCH', async () => {
    mockFetch.mockResolvedValue({ id: 7, title: 'Nuevo nombre', tags: [1, 3] })
    const updated = await updateDocument(7, { title: 'Nuevo nombre', tags: [1, 3] })
    expect(updated.title).toBe('Nuevo nombre')
    expect(mockFetch).toHaveBeenCalledWith('http://gateway/api/documents/7/', {
      method: 'PATCH', body: JSON.stringify({ title: 'Nuevo nombre', tags: [1, 3] }),
    })
  })
  it('elimina por la ruta REST con DELETE', async () => {
    mockFetch.mockResolvedValue(undefined)
    await deleteDocument(7)
    expect(mockFetch).toHaveBeenCalledWith('http://gateway/api/documents/7/', { method: 'DELETE' })
  })
  it('propaga un fallo del servidor sin fingir éxito', async () => {
    const failure = new Error('Permiso denegado')
    mockFetch.mockImplementationOnce(() => Promise.reject(failure))
    await expect(deleteDocument(7)).rejects.toBe(failure)
  })
})
