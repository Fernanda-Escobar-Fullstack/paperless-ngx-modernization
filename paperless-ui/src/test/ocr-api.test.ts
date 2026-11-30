import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockFetch, mockBlob } = vi.hoisted(() => ({ mockFetch: vi.fn(), mockBlob: vi.fn() }))
vi.mock('../services/http', () => ({ apiFetch: mockFetch, apiBlob: mockBlob }))
vi.mock('../lib/config', () => ({ config: { demoMode: false, ocrApi: 'http://gateway/v1/ocr' } }))

import { downloadOcrArtifact, getOcrJob, getOcrResult, listOcrJobs, submitOcrJob } from '../services/ocr'

beforeEach(() => { mockFetch.mockReset(); mockBlob.mockReset() })

describe('Contrato OCR US-20', () => {
  it('envía el archivo en el campo multipart file, no document', async () => {
    mockFetch.mockResolvedValue({ jobId: 'job-id', status: 'queued' })
    const file = new File(['%PDF-'], 'prueba.pdf', { type: 'application/pdf' })
    await submitOcrJob(file)
    const [url, options] = mockFetch.mock.calls[0]
    expect(url).toBe('http://gateway/v1/ocr/jobs')
    expect(options.method).toBe('POST')
    expect(options.body).toBeInstanceOf(FormData)
    const uploadedFile = options.body.get('file')
    expect(uploadedFile).toBeInstanceOf(File)
    expect(uploadedFile).toMatchObject({
      name: file.name,
      type: file.type,
      size: file.size,
    })
    expect(JSON.parse(String(options.body.get('options')))).toEqual({ languages: ['spa', 'eng'], mode: 'skip' })
  })
  it('usa las rutas reales de lista, estado, resultado y archivo', async () => {
    mockFetch.mockResolvedValue({ items: [] })
    mockBlob.mockResolvedValue(new Blob(['pdf']))
    await listOcrJobs()
    await getOcrJob('abc-123')
    await getOcrResult('abc-123')
    await downloadOcrArtifact('abc-123')
    expect(mockFetch.mock.calls.map(call => call[0])).toEqual([
      'http://gateway/v1/ocr/jobs?page=1&pageSize=20',
      'http://gateway/v1/ocr/jobs/abc-123',
      'http://gateway/v1/ocr/jobs/abc-123/result',
    ])
    expect(mockBlob).toHaveBeenCalledWith('http://gateway/v1/ocr/jobs/abc-123/result/artifact')
  })
})
