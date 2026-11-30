export type OcrStatus = 'queued' | 'processing' | 'succeeded' | 'failed' | 'cancelled'
export type OcrAccess = 'ocr:extract' | 'ocr:job-read' | 'ocr:job-cancel'
export interface OcrJob {
  jobId: string
  status: OcrStatus
  documentId?: number | null
  clientReference?: string | null
  source?: { kind: 'upload' | 'reference'; filename?: string; mimeType?: string; sizeBytes?: number }
  options?: { languages?: string[]; mode?: string }
  progress?: { pagesProcessed: number; pagesTotal: number }
  attempts: number
  createdAt: string
  startedAt?: string
  finishedAt?: string
  failure?: { code: string; message: string; retryable: boolean }
}
export interface OcrResult {
  jobId: string
  documentId?: number | null
  text: string
  pageCount: number
  warnings?: string[]
  artifact?: { href: string; mimeType: string; sizeBytes: number; sha256: string } | null
}
export interface OcrJobPage {
  items: OcrJob[]
  pagination: { page: number; pageSize?: number; total: number; totalPages: number }
}
export function isOcrActive(status: OcrStatus) {
  return status === 'queued' || status === 'processing'
}
