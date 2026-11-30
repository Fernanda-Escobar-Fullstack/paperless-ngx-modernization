import { beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import * as httpModule from '../services/http'
import {
  deleteDocument,
  getDocument,
  listDocuments,
  listInboxDocuments,
  listNamedItems,
  updateDocument,
} from '../services/documents'
import { listRecentPaperlessTasks } from '../services/tasks'
import {
  downloadOcrArtifact,
  getOcrJob,
  getOcrResult,
  listOcrJobs,
  submitOcrJob,
} from '../services/ocr'
import { getPaperlessAccess } from '../services/paperlessAccess'

describe('API Services Integration Layer (AC5)', () => {
  let apiFetchSpy: MockInstance<typeof httpModule.apiFetch>
  let apiBlobSpy: MockInstance<typeof httpModule.apiBlob>

  beforeEach(() => {
    vi.restoreAllMocks()
    apiFetchSpy = vi.spyOn(httpModule, 'apiFetch').mockResolvedValue({})
    apiBlobSpy = vi.spyOn(httpModule, 'apiBlob').mockResolvedValue(new Blob())
  })

  describe('documents service', () => {
    it('listDocuments construye URLSearchParams con page, page_size y ordering -added', async () => {
      const mockResult = { count: 1, next: null, previous: null, results: [{ id: 10, title: 'Doc' }] }
      apiFetchSpy.mockResolvedValue(mockResult)

      const result = await listDocuments(2, 20, 'factura')

      expect(result).toBe(mockResult)
      expect(apiFetchSpy).toHaveBeenCalledTimes(1)
      const url = apiFetchSpy.mock.calls[0][0]
      expect(url).toContain('documents/?')
      expect(url).toContain('page=2')
      expect(url).toContain('page_size=20')
      expect(url).toContain('ordering=-added')
      expect(url).toContain('query=factura')
    })

    it('listInboxDocuments agrega parámetro is_in_inbox=true', async () => {
      await listInboxDocuments(1, 10)

      const url = apiFetchSpy.mock.calls[0][0]
      expect(url).toContain('is_in_inbox=true')
    })

    it('getDocument solicita el documento por ID exacto', async () => {
      const mockDoc = { id: 77, title: 'Documento 77' }
      apiFetchSpy.mockResolvedValue(mockDoc)

      const doc = await getDocument(77)
      expect(doc).toBe(mockDoc)
      expect(apiFetchSpy.mock.calls[0][0]).toContain('documents/77/')
    })

    it('updateDocument envía método PATCH con payload serializado', async () => {
      await updateDocument(42, { title: 'Título Nuevo', document_type: 5 })

      expect(apiFetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('documents/42/'),
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ title: 'Título Nuevo', document_type: 5 }),
        })
      )
    })

    it('deleteDocument envía método DELETE', async () => {
      await deleteDocument(88)

      expect(apiFetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('documents/88/'),
        expect.objectContaining({ method: 'DELETE' })
      )
    })

    it('listNamedItems pagina y recolecta todos los elementos de un recurso', async () => {
      apiFetchSpy.mockResolvedValueOnce({
        count: 2,
        next: null,
        results: [
          { id: 1, name: 'Tag 1' },
          { id: 2, name: 'Tag 2' },
        ],
      })

      const items = await listNamedItems('tags')
      expect(items).toHaveLength(2)
      expect(items[0].name).toBe('Tag 1')
      expect(apiFetchSpy.mock.calls[0][0]).toContain('tags/?page=1&page_size=100')
    })
  })

  describe('tasks service', () => {
    it('listRecentPaperlessTasks solicita historial de tareas ordenadas por date_created', async () => {
      const mockTasks = { count: 3, next: null, previous: null, results: [] }
      apiFetchSpy.mockResolvedValue(mockTasks)

      const tasks = await listRecentPaperlessTasks(1, 15)
      expect(tasks).toBe(mockTasks)
      const url = apiFetchSpy.mock.calls[0][0]
      expect(url).toContain('tasks/?')
      expect(url).toContain('ordering=-date_created')
      expect(url).toContain('page_size=15')
    })
  })

  describe('ocr service', () => {
    it('listOcrJobs consulta la ruta de jobs con paginación', async () => {
      await listOcrJobs()
      expect(apiFetchSpy.mock.calls[0][0]).toContain('jobs?page=1&pageSize=20')
    })

    it('submitOcrJob envía FormData con archivo y opciones de idiomas', async () => {
      const file = new File(['mock content'], 'escaneo.pdf', { type: 'application/pdf' })
      await submitOcrJob(file)

      expect(apiFetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('jobs'),
        expect.objectContaining({
          method: 'POST',
          body: expect.any(FormData),
        })
      )
    })

    it('getOcrJob y getOcrResult consultan los endpoints correspondientes', async () => {
      await getOcrJob('job-abc-123')
      expect(apiFetchSpy.mock.calls[0][0]).toContain('jobs/job-abc-123')

      await getOcrResult('job-abc-123')
      expect(apiFetchSpy.mock.calls[1][0]).toContain('jobs/job-abc-123/result')
    })

    it('downloadOcrArtifact descarga el artefacto binario a través de apiBlob', async () => {
      await downloadOcrArtifact('job-abc-123')
      expect(apiBlobSpy.mock.calls[0][0]).toContain('jobs/job-abc-123/result/artifact')
    })
  })

  describe('paperlessAccess service', () => {
    it('obtiene los permisos efectivos de Paperless desde /ui_settings/', async () => {
      apiFetchSpy.mockResolvedValue({
        permissions: ['documents.change_document', 'documents.delete_document'],
      })

      const access = await getPaperlessAccess()
      expect(access).toBeDefined()
      expect(apiFetchSpy.mock.calls[0][0]).toContain('ui_settings/')
    })
  })
})

