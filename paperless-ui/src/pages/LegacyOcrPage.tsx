import { useMutation, useQuery } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { FileText, ScanText } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { ErrorState, LoadingState } from '../components/ui/StateView'
import { readableError } from '../lib/utils'
import { getDocument } from '../services/documents'
import { readProcessingTask, sendDocument } from '../services/upload'

// The native Paperless OCR is part of its document import pipeline: unlike
// /v1/ocr/jobs, it stores the document and returns a Paperless processing task.
// Do not pretend that the two different APIs return interchangeable job IDs.
export function LegacyOcrPage() {
  const [file, setFile] = useState<File | null>(null)
  const [taskId, setTaskId] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)
  const upload = useMutation({
    mutationFn: (selected: File) => sendDocument(selected, setProgress, new AbortController().signal),
    onSuccess: id => { setTaskId(id); setFile(null) },
  })
  const task = useQuery({
    queryKey: ['legacy-ocr-task', taskId],
    queryFn: ({ signal }) => readProcessingTask(taskId!, signal),
    enabled: !!taskId,
    refetchInterval: query => {
      const status = query.state.data?.status.toUpperCase()
      return status === 'SUCCESS' || status === 'FAILURE' || status === 'REVOKED' ? false : 3000
    },
  })
  const status = task.data?.status.toUpperCase()
  const documentId = task.data?.related_document_ids?.[0]
  const document = useQuery({
    queryKey: ['legacy-ocr-document', documentId],
    queryFn: () => getDocument(documentId!),
    enabled: status === 'SUCCESS' && typeof documentId === 'number',
  })
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!file || !file.size || upload.isPending) return
    setTaskId(null)
    setProgress(0)
    upload.mutate(file)
  }
  return <div className="page-stack">
    <div className="page-header">
      <div><span className="eyebrow"><ScanText size={16}/> PROCESAMIENTO</span>
        <h1>OCR de documentos</h1>
        <p>Modo legacy: el OCR nativo de Paperless procesa e incorpora el archivo a tu biblioteca.</p>
      </div>
    </div>
    <Card className="ocr-panel">
      <h2>Nuevo documento para OCR nativo</h2>
      <form className="ocr-upload-form" onSubmit={submit}>
        <label>Seleccionar archivo
          <input type="file" accept=".pdf,.jpg,.jpeg,.png,.tiff,.tif,.webp,.bmp,.gif,application/pdf,image/*"
            onChange={event => setFile(event.target.files?.[0] ?? null)} disabled={upload.isPending}/>
        </label>
        {file && <p className="muted-text">{file.name} · {(file.size / 1024 / 1024).toFixed(2)} MiB</p>}
        {upload.isError && <p role="alert" className="form-error">{readableError(upload.error)}</p>}
        <Button type="submit" disabled={!file || file.size === 0 || upload.isPending}>
          {upload.isPending ? `Subiendo… ${progress}%` : 'Subir y procesar en Paperless'}
        </Button>
        <p className="muted-text">La ruta legacy usa /api/documents/post_document/. No genera trabajos /v1/ocr/jobs.</p>
      </form>
    </Card>
    {upload.isSuccess && <Card className="ocr-panel">
      <h2><FileText size={18}/> Resultado de importación</h2>
      {!taskId ? <p>Archivo recibido por Paperless. Consulta su estado en la biblioteca.</p> :
        task.isError ? <ErrorState message={readableError(task.error)} onRetry={() => void task.refetch()}/> :
        task.isPending || !status ? <LoadingState label="Esperando el resultado de Paperless…"/> :
        <div>
          <p>Trabajo: {taskId} · Estado: {status}</p>
          {status === 'FAILURE' && <p role="alert" className="form-error">Paperless no pudo procesar el archivo. Revisa los logs del webserver.</p>}
          {status === 'SUCCESS' && document.isPending && documentId && <LoadingState label="Leyendo el documento procesado…"/>}
          {status === 'SUCCESS' && document.isError && <ErrorState message={readableError(document.error)} onRetry={() => void document.refetch()}/>}
          {status === 'SUCCESS' && document.data && <div>
            <p>Documento: <Link to={`/documentos/${document.data.id}`}>{document.data.title}</Link></p>
            <pre className="ocr-text">{document.data.content || 'El documento no tiene texto extraído disponible.'}</pre>
          </div>}
          {status === 'SUCCESS' && !documentId && <p>Importación finalizada. Revisa el documento en tu biblioteca.</p>}
        </div>}
      <p><Link to="/documentos">Ir a la biblioteca</Link></p>
    </Card>}
  </div>
}
