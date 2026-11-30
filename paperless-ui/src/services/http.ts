import { accessToken } from './auth'

export class ApiError extends Error {
  constructor(public status: number, message: string, public correlationId?: string) {
    super(message)
    this.name = 'ApiError'
  }
}

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers)
  if (!(options.body instanceof FormData) && options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const token = await accessToken()
  if (token) headers.set('Authorization', `Bearer ${token}`)
  headers.set('X-Correlation-ID', crypto.randomUUID())

  let response: Response
  try {
    response = await fetch(url, { ...options, headers, credentials: 'omit' })
  } catch {
    throw new ApiError(0, 'No pudimos conectar con tus documentos. Revisa tu conexión e inténtalo de nuevo.')
  }
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null)
    const info = body && typeof body === 'object' ? body as Record<string, unknown> : {}
    const detail = typeof info.detail === 'string' ? info.detail : undefined
    const message = typeof info.message === 'string' ? info.message : undefined
    const correlation = response.headers.get('X-Correlation-ID') ?? undefined
    throw new ApiError(response.status, detail || message || `Error HTTP ${response.status}`, correlation)
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

export async function apiBlob(url: string): Promise<Blob> {
  const token = await accessToken()
  const headers = new Headers({ 'X-Correlation-ID': crypto.randomUUID() })
  if (token) headers.set('Authorization', `Bearer ${token}`)
  const response = await fetch(url, { headers, credentials: 'omit' })
  if (!response.ok) throw new ApiError(response.status, `No pudimos mostrar este documento. Inténtalo de nuevo.`)
  return response.blob()
}
