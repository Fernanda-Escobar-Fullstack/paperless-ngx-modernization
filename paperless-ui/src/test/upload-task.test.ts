import { describe, expect, it, vi } from 'vitest'

const { mockFetch } = vi.hoisted(() => ({ mockFetch: vi.fn() }))
vi.mock('../services/http', () => ({ apiFetch: mockFetch }))
vi.mock('../services/auth', () => ({ accessToken: vi.fn().mockResolvedValue(undefined) }))
vi.mock('../lib/config', () => ({ config: { demoMode: false, paperlessApi: 'http://gateway/api' } }))
import { readProcessingTask } from '../services/upload'

describe('Seguimiento de un documento', () => {
  it('consulta el estado de la tarea usando el identificador devuelto al subir', async () => {
    const task = { task_id: 'abc-123', status: 'success', related_document_ids: [19] }
    mockFetch.mockResolvedValueOnce({ count: 1, next: null, previous: null, results: [task] })
    await expect(readProcessingTask('abc-123', new AbortController().signal)).resolves.toEqual(task)
    const [url] = mockFetch.mock.calls[0] as [string]
    expect(url).toContain('/tasks/?')
    expect(new URL(url).searchParams.get('task_id')).toBe('abc-123')
  })
})
