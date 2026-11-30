import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { readProcessingTask, sendDocument } from '../services/upload'
import { documentFailureMessage } from '../lib/documentIssues'

export type UploadPhase = 'uploading' | 'processing' | 'completed' | 'error' | 'unverified'
export type UploadItem = { id: string; name: string; phase: UploadPhase; progress: number; message: string; documentId?: number }
type UploadContextType = { items: UploadItem[]; uploadFiles: (files: File[]) => void; dismiss: (id: string) => void }
const UploadContext = createContext<UploadContextType | null>(null)
const POLL_MS = 3000
const MAX_ATTEMPTS = 300 // At most 15 minutes; never claim success without confirmation.

export function UploadProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<UploadItem[]>([])
  const controllers = useRef(new Map<string, AbortController>())
  const client = useQueryClient()
  useEffect(() => () => { controllers.current.forEach(controller => controller.abort()); controllers.current.clear() }, [])
  const patch = useCallback((id: string, changes: Partial<UploadItem>) => {
    setItems(current => current.map(item => item.id === id ? { ...item, ...changes } : item))
  }, [])
  const runUpload = useCallback(async (file: File, id: string, controller: AbortController) => {
    try {
      const taskId = await sendDocument(file, percent => patch(id, { progress: percent }), controller.signal)
      if (controller.signal.aborted) return
      patch(id, { phase: 'processing', progress: 100, message: 'Preparando documento…' })
      await client.invalidateQueries({ queryKey: ['documents'] })
      if (!taskId) {
        patch(id, { phase: 'unverified', message: 'Archivo recibido. Aún no podemos confirmar si está listo.' })
        return
      }
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        if (controller.signal.aborted) return
        let task
        try { task = await readProcessingTask(taskId, controller.signal) }
        catch {
          if (!controller.signal.aborted) patch(id, { phase: 'unverified', message: 'Archivo recibido. No pudimos confirmar su estado. Revísalo en Documentos.' })
          return
        }
        if (task?.status?.toLowerCase() === 'success') {
          patch(id, { phase: 'completed', message: 'Documento listo', documentId: task.related_document_ids?.[0] })
          await client.invalidateQueries({ queryKey: ['documents'] })
          return
        }
        if (task?.status?.toLowerCase() === 'failure' || task?.status?.toLowerCase() === 'revoked') {
          patch(id, { phase: 'error', message: documentFailureMessage(task) })
          return
        }
        await new Promise<void>(resolve => setTimeout(resolve, POLL_MS))
      }
      if (!controller.signal.aborted) patch(id, { phase: 'unverified', message: 'Está tardando más de lo habitual. Consulta tus documentos más tarde.' })
    } catch (error) {
      if (!controller.signal.aborted) patch(id, { phase: 'error', message: error instanceof Error ? error.message : 'No se pudo subir el archivo.' })
    } finally { controllers.current.delete(id) }
  }, [client, patch])
  const uploadFiles = useCallback((files: File[]) => {
    const newItems = files.map(file => ({ file, id: crypto.randomUUID() }))
    setItems(current => [...newItems.map(({ file, id }) => ({ id, name: file.name, phase: 'uploading' as const, progress: 0, message: 'Subiendo archivo…' })), ...current])
    for (const { file, id } of newItems) {
      const controller = new AbortController()
      controllers.current.set(id, controller)
      void runUpload(file, id, controller)
    }
  }, [runUpload])
  const dismiss = useCallback((id: string) => {
    setItems(current => current.filter(item => item.id !== id || item.phase === 'uploading' || item.phase === 'processing'))
  }, [])
  return <UploadContext.Provider value={{ items, uploadFiles, dismiss }}>{children}</UploadContext.Provider>
}

export function useUploads() {
  const context = useContext(UploadContext)
  if (!context) throw new Error('useUploads requiere UploadProvider')
  return context
}
