import { config } from '../lib/config'
import { accessToken } from './auth'
import { apiFetch } from './http'
import type { Paginated } from '../types/document'
import { uploadRequestFailureMessage } from '../lib/documentIssues'

export interface ProcessingTask {
  task_id: string
  status: 'pending' | 'started' | 'success' | 'failure' | 'revoked' | 'PENDING' | 'STARTED' | 'SUCCESS' | 'FAILURE' | 'REVOKED'
  related_document_ids?: number[]
  result_data?: unknown
  result?: unknown
  error?: unknown
  error_code?: unknown
  error_message?: unknown
  failure?: unknown
  detail?: unknown
  message?: unknown
}

/** The progress callback is based on real upload bytes, not a simulated timer. */
export async function sendDocument(file: File, onProgress: (percent: number) => void, signal: AbortSignal): Promise<string | null> {
  if (config.demoMode) throw new Error('La carga de archivos no está disponible en la vista de demostración.')
  const token = await accessToken()
  if (signal.aborted) throw new Error('Se canceló la carga.')
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const abort = () => xhr.abort()
    signal.addEventListener('abort', abort, { once: true })
    const cleanup = () => signal.removeEventListener('abort', abort)
    xhr.open('POST', `${config.paperlessApi}/documents/post_document/`)
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    xhr.setRequestHeader('X-Correlation-ID', crypto.randomUUID())
    xhr.upload.onprogress = event => {
      if (event.lengthComputable && event.total > 0) onProgress(Math.min(100, Math.round(100 * event.loaded / event.total)))
    }
    xhr.onload = () => {
      cleanup()
      if (xhr.status < 200 || xhr.status >= 300) {
        let responseBody: unknown
        try { responseBody = JSON.parse(xhr.responseText) as unknown } catch { responseBody = undefined }
        reject(new Error(uploadRequestFailureMessage(xhr.status, responseBody)))
        return
      }
      // Paperless normally returns a JSON-encoded task ID string.
      try {
        const data: unknown = JSON.parse(xhr.responseText)
        const taskId = typeof data === 'string' ? data : data && typeof data === 'object' && 'task_id' in data ? (data as { task_id?: unknown }).task_id : null
        resolve(typeof taskId === 'string' && taskId.trim() ? taskId : null)
      } catch { resolve(null) }
    }
    xhr.onerror = () => { cleanup(); reject(new Error('No se pudo conectar. Comprueba tu conexión e inténtalo de nuevo.')) }
    xhr.onabort = () => { cleanup(); reject(new Error('Se canceló la carga.')) }
    const form = new FormData()
    form.append('document', file, file.name)
    form.append('from_webui', 'true')
    xhr.send(form)
  })
}

export async function readProcessingTask(taskId: string, signal: AbortSignal): Promise<ProcessingTask | undefined> {
  const params = new URLSearchParams({ page: '1', page_size: '1', task_id: taskId })
  const data = await apiFetch<Paginated<ProcessingTask>>(`${config.paperlessApi}/tasks/?${params}`, { signal })
  return data.results.find(task => task.task_id === taskId)
}
