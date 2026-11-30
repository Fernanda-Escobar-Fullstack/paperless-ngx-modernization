import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiBlob, apiFetch, ApiError } from '../services/http'
import * as authService from '../services/auth'

describe('HTTP Client & API Error Handling (AC4 & AC5)', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(authService, 'accessToken').mockResolvedValue('mock-jwt-token-123')
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  describe('apiFetch', () => {
    it('inyecta Authorization Bearer y X-Correlation-ID en cada petición', async () => {
      const mockResponse = new Response(JSON.stringify({ success: true, count: 5 }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'X-Correlation-ID': 'resp-corr-999',
        },
      })
      const fetchMock = vi.fn().mockResolvedValue(mockResponse)
      globalThis.fetch = fetchMock as unknown as typeof fetch

      const result = await apiFetch<{ success: boolean; count: number }>('http://gateway/api/test')

      expect(result).toEqual({ success: true, count: 5 })
      expect(fetchMock).toHaveBeenCalledTimes(1)

      const [calledUrl, calledInit] = fetchMock.mock.calls[0] as [string, RequestInit]
      expect(calledUrl).toBe('http://gateway/api/test')

      const headers = calledInit.headers as Headers
      expect(headers.get('Authorization')).toBe('Bearer mock-jwt-token-123')
      expect(headers.get('X-Correlation-ID')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
      expect(calledInit.credentials).toBe('omit')
    })

    it('asigna Content-Type application/json automáticamente para payloads que no son FormData', async () => {
      const mockResponse = new Response(JSON.stringify({ id: 10 }), { status: 200 })
      const fetchMock = vi.fn().mockResolvedValue(mockResponse)
      globalThis.fetch = fetchMock as unknown as typeof fetch

      await apiFetch('http://gateway/api/resource', {
        method: 'POST',
        body: JSON.stringify({ name: 'Nuevo elemento' }),
      })

      const [, calledInit] = fetchMock.mock.calls[0] as [string, RequestInit]
      const headers = calledInit.headers as Headers
      expect(headers.get('Content-Type')).toBe('application/json')
    })

    it('no sobreescribe Content-Type cuando el body es FormData', async () => {
      const mockResponse = new Response(JSON.stringify({ uploaded: true }), { status: 200 })
      const fetchMock = vi.fn().mockResolvedValue(mockResponse)
      globalThis.fetch = fetchMock as unknown as typeof fetch

      const form = new FormData()
      form.append('archivo', new Blob(['test']), 'doc.pdf')

      await apiFetch('http://gateway/api/upload', {
        method: 'POST',
        body: form,
      })

      const [, calledInit] = fetchMock.mock.calls[0] as [string, RequestInit]
      const headers = calledInit.headers as Headers
      expect(headers.has('Content-Type')).toBe(false)
    })

    it('retorna undefined sin error ante respuestas HTTP 204 No Content', async () => {
      const mockResponse = new Response(null, { status: 204 })
      globalThis.fetch = vi.fn().mockResolvedValue(mockResponse)

      const result = await apiFetch('http://gateway/api/documents/42/', { method: 'DELETE' })
      expect(result).toBeUndefined()
    })

    it('lanza ApiError con detalle y correlationId ante respuestas HTTP 400', async () => {
      globalThis.fetch = vi.fn().mockImplementation(() =>
        Promise.resolve(
          new Response(
            JSON.stringify({ detail: 'Parámetros de consulta inválidos' }),
            {
              status: 400,
              headers: {
                'Content-Type': 'application/json',
                'X-Correlation-ID': 'corr-err-400',
              },
            }
          )
        )
      )

      await expect(apiFetch('http://gateway/api/bad-request')).rejects.toThrow(ApiError)

      try {
        await apiFetch('http://gateway/api/bad-request')
      } catch (err: unknown) {
        expect(err).toBeInstanceOf(ApiError)
        const apiErr = err as ApiError
        expect(apiErr.name).toBe('ApiError')
        expect(apiErr.status).toBe(400)
        expect(apiErr.message).toBe('Parámetros de consulta inválidos')
        expect(apiErr.correlationId).toBe('corr-err-400')
      }
    })

    it('lanza ApiError ante HTTP 401 Unauthorized cuando el token expira o es rechazado', async () => {
      const mockResponse = new Response(
        JSON.stringify({ message: 'Token expirado o inválido' }),
        { status: 401, headers: { 'X-Correlation-ID': 'corr-401' } }
      )
      globalThis.fetch = vi.fn().mockResolvedValue(mockResponse)

      await expect(apiFetch('http://gateway/api/protected')).rejects.toMatchObject({
        name: 'ApiError',
        status: 401,
        message: 'Token expirado o inválido',
        correlationId: 'corr-401',
      })
    })

    it('lanza ApiError ante HTTP 403 Forbidden por permisos insuficientes', async () => {
      const mockResponse = new Response(
        JSON.stringify({ detail: 'No tienes permisos para realizar esta operación.' }),
        { status: 403 }
      )
      globalThis.fetch = vi.fn().mockResolvedValue(mockResponse)

      await expect(apiFetch('http://gateway/api/forbidden')).rejects.toMatchObject({
        name: 'ApiError',
        status: 403,
        message: 'No tienes permisos para realizar esta operación.',
      })
    })

    it('lanza ApiError con status 0 ante fallas de red o desconexión del gateway', async () => {
      globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))

      await expect(apiFetch('http://gateway/api/down')).rejects.toMatchObject({
        name: 'ApiError',
        status: 0,
        message: 'No pudimos conectar con tus documentos. Revisa tu conexión e inténtalo de nuevo.',
      })
    })

    it('propaga error de sesión cuando accessToken falla', async () => {
      vi.spyOn(authService, 'accessToken').mockRejectedValue(
        new Error('La sesión expiró. Vuelve a iniciar sesión.')
      )

      await expect(apiFetch('http://gateway/api/check')).rejects.toThrow(
        'La sesión expiró. Vuelve a iniciar sesión.'
      )
    })
  })

  describe('apiBlob', () => {
    it('retorna un Blob correctamente ante HTTP 200', async () => {
      const blobData = new Blob(['%PDF-1.4 contenido binario'], { type: 'application/pdf' })
      const mockResponse = new Response(blobData, {
        status: 200,
        headers: { 'Content-Type': 'application/pdf' },
      })
      const fetchMock = vi.fn().mockResolvedValue(mockResponse)
      globalThis.fetch = fetchMock as unknown as typeof fetch

      const result = await apiBlob('http://gateway/api/documents/1/preview')
      expect(result).toBeInstanceOf(Blob)
      expect(result.size).toBeGreaterThan(0)

      const [, calledInit] = fetchMock.mock.calls[0] as [string, RequestInit]
      expect((calledInit.headers as Headers).get('Authorization')).toBe('Bearer mock-jwt-token-123')
    })

    it('lanza ApiError cuando la petición del blob no es exitosa', async () => {
      const mockResponse = new Response('Not Found', { status: 404 })
      globalThis.fetch = vi.fn().mockResolvedValue(mockResponse)

      await expect(apiBlob('http://gateway/api/documents/999/preview')).rejects.toMatchObject({
        name: 'ApiError',
        status: 404,
        message: 'No pudimos mostrar este documento. Inténtalo de nuevo.',
      })
    })
  })
})
