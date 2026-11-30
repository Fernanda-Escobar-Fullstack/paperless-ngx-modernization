import { config } from '../lib/config'
import { apiBlob, apiFetch } from './http'
import type { OcrJob, OcrJobPage, OcrResult } from '../types/ocr'

const url = `${config.ocrApi}/jobs`

export async function listOcrJobs(): Promise<OcrJobPage> {
  if (config.demoMode) return { items: [], pagination: { page: 1, total: 0, totalPages: 0 } }
  return apiFetch<OcrJobPage>(`${url}?page=1&pageSize=20`)
}

export async function submitOcrJob(file: File): Promise<OcrJob> {
  if (config.demoMode) throw new Error('El OCR real no se ejecuta en modo demostración.')
  const form = new FormData()
  form.append('file', file, file.name) // Field name defined in OCR OpenAPI v1.
  form.append('options', JSON.stringify({ languages: ['spa', 'eng'], mode: 'skip' }))
  return apiFetch<OcrJob>(url, { method: 'POST', body: form })
}

export async function getOcrJob(jobId: string): Promise<OcrJob> {
  return apiFetch<OcrJob>(`${url}/${encodeURIComponent(jobId)}`)
}

export async function getOcrResult(jobId: string): Promise<OcrResult> {
  return apiFetch<OcrResult>(`${url}/${encodeURIComponent(jobId)}/result`)
}

export async function downloadOcrArtifact(jobId: string): Promise<Blob> {
  // Use the known contract route, not an arbitrary URL returned by the backend.
  return apiBlob(`${url}/${encodeURIComponent(jobId)}/result/artifact`)
}
