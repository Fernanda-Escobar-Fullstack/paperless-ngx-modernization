import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type FormEvent } from 'react'
import { ArrowDownToLine, FileText, RefreshCw, ScanText, Upload } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { ErrorState, LoadingState } from '../components/ui/StateView'
import { config } from '../lib/config'
import { formatDate, readableError } from '../lib/utils'
import { useAuth } from '../providers/AuthProvider'
import { downloadOcrArtifact, getOcrJob, getOcrResult, listOcrJobs, submitOcrJob } from '../services/ocr'
import { isOcrActive, type OcrJob } from '../types/ocr'

const labels = { queued: 'En cola', processing: 'Procesando', succeeded: 'Finalizado', failed: 'Error', cancelled: 'Cancelado' }

export function OcrPage() {
  const { canOcrExtract, canOcrRead } = useAuth()
  const client = useQueryClient()
  const [file, setFile] = useState<File | null>(null)
  const [jobId, setJobId] = useState('')
  const [downloadError, setDownloadError] = useState('')
  const [downloadBusy, setDownloadBusy] = useState(false)
  const jobs = useQuery({ queryKey: ['ocr-jobs'], queryFn: listOcrJobs, enabled: canOcrRead && !config.demoMode, refetchInterval: query => {
    const data = query.state.data
    return data?.items.some(job => isOcrActive(job.status)) ? 3000 : 15000
  } })
  const job = useQuery({ queryKey: ['ocr-job', jobId], queryFn: () => getOcrJob(jobId), enabled: !!jobId && canOcrRead && !config.demoMode, refetchInterval: query => {
    return query.state.data && isOcrActive(query.state.data.status) ? 2500 : false
  } })
  const result = useQuery({ queryKey: ['ocr-result', jobId], queryFn: () => getOcrResult(jobId), enabled: !!jobId && canOcrRead && job.data?.status === 'succeeded' && !config.demoMode })
  const submit = useMutation({
    mutationFn: (selectedFile: File) => submitOcrJob(selectedFile),
    onSuccess: async created => {
      setJobId(created.jobId)
      setFile(null)
      client.setQueryData(['ocr-job', created.jobId], created)
      await client.invalidateQueries({ queryKey: ['ocr-jobs'] })
    },
  })
  useEffect(() => { setDownloadError('') }, [jobId])
  function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (file && canOcrExtract && !submit.isPending) submit.mutate(file)
  }
  async function download() {
    if (!jobId || !canOcrRead) return
    setDownloadError(''); setDownloadBusy(true)
    try {
      const blob = await downloadOcrArtifact(jobId)
      const blobUrl = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = blobUrl
      anchor.download = `ocr-${jobId}.pdf`
      anchor.click()
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 30000)
    } catch (error) { setDownloadError(readableError(error)) }
    finally { setDownloadBusy(false) }
  }
  function renderJob(current: OcrJob) {
    return <button type="button" className={`ocr-job ${jobId === current.jobId ? 'ocr-job-active' : ''}`} key={current.jobId} onClick={() => setJobId(current.jobId)}>
      <span><strong>{current.source?.filename || `Trabajo ${current.jobId.slice(0, 8)}`}</strong><small>{formatDate(current.createdAt)}</small></span>
      <span className={`ocr-status ocr-${current.status}`}>{labels[current.status]}</span>
    </button>
  }
  return <div className="page-stack">
    <div className="page-header"><div><span className="eyebrow"><ScanText size={16}/> PROCESAMIENTO</span><h1>OCR de documentos</h1><p>Envía archivos al microservicio OCR, revisa su estado y consulta el texto reconocido.</p></div></div>
    {config.demoMode && <Card className="ocr-notice"><h2>Modo demostración</h2><p>El procesamiento real está desactivado. Para ejecutar OCR debes conectar el backend y cambiar VITE_DEMO_MODE a false.</p></Card>}
    {!config.demoMode && !canOcrRead && !canOcrExtract && <Card className="ocr-notice"><h2>Sin permisos OCR</h2><p>Necesitas los roles del cliente ocr-api en Keycloak. Pide al administrador que te asigne los permisos autorizados.</p></Card>}
    <div className="ocr-grid">
      <Card className="ocr-panel"><div className="card-header"><div><h2><Upload size={18}/> Nuevo trabajo OCR</h2><p>PDF, JPG, PNG, TIFF, WEBP, BMP o GIF. Hasta 50 MiB.</p></div></div>
        <form className="ocr-upload-form" onSubmit={onSubmit}>
          <label>Seleccionar archivo<input type="file" accept=".pdf,.jpg,.jpeg,.png,.tiff,.tif,.webp,.bmp,.gif,application/pdf,image/*" onChange={event => setFile(event.target.files?.[0] || null)} disabled={!canOcrExtract || submit.isPending || config.demoMode}/></label>
          {file && <p className="muted-text">{file.name} · {(file.size / 1024 / 1024).toFixed(2)} MiB</p>}
          {file && file.size > 50 * 1024 * 1024 && <p role="alert" className="form-error">El archivo supera los 50 MiB permitidos.</p>}
          {submit.isError && <p role="alert" className="form-error">{readableError(submit.error)}</p>}
          {submit.isSuccess && <p role="status" className="form-success">Trabajo recibido: {submit.data.jobId}</p>}
          <Button type="submit" disabled={!file || file.size === 0 || file.size > 50 * 1024 * 1024 || !canOcrExtract || submit.isPending || config.demoMode}>{submit.isPending ? 'Enviando…' : 'Iniciar OCR'}</Button>
          <p className="muted-text">Este flujo procesa el archivo en el microservicio OCR. No lo añade automáticamente a la biblioteca de Paperless.</p>
        </form>
      </Card>
      <Card className="ocr-panel"><div className="card-header"><div><h2>Trabajos recientes</h2><p>Selecciona uno para ver su resultado</p></div><Button variant="secondary" size="sm" disabled={!canOcrRead || config.demoMode} onClick={() => void jobs.refetch()}><RefreshCw size={15}/> Actualizar</Button></div>
        {jobs.isPending && canOcrRead && !config.demoMode ? <LoadingState label="Cargando trabajos OCR…"/> : jobs.isError ? <ErrorState message={readableError(jobs.error)} onRetry={() => void jobs.refetch()}/> : <div className="ocr-job-list">{jobs.data?.items.length ? jobs.data.items.map(renderJob) : <p className="muted-text">No hay trabajos OCR para mostrar.</p>}</div>}
      </Card>
    </div>
    {jobId && !canOcrRead && <Card className="ocr-notice"><h2>Trabajo enviado</h2><p>Identificador: {jobId}. No tienes permiso ocr:job-read para consultar su estado o resultado.</p></Card>}
    {jobId && canOcrRead && <Card className="ocr-panel"><div className="card-header"><div><h2><FileText size={18}/> Resultado del trabajo</h2><p>Identificador: {jobId}</p></div></div>
      <div className="ocr-result">
        {job.isPending ? <LoadingState label="Consultando estado…"/> : job.isError ? <ErrorState message={readableError(job.error)} onRetry={() => void job.refetch()}/> : <>
          <p>Estado: <span className={`ocr-status ocr-${job.data.status}`}>{labels[job.data.status]}</span></p>
          {job.data.progress && <p>Páginas: {job.data.progress.pagesProcessed} de {job.data.progress.pagesTotal}</p>}
          {job.data.status === 'failed' && <p className="form-error" role="alert">{job.data.failure?.code || 'OCR_ERROR'}: {job.data.failure?.message || 'No se pudo procesar el documento.'}</p>}
          {job.data.status === 'cancelled' && <p>El trabajo fue cancelado.</p>}
          {isOcrActive(job.data.status) && <p>El OCR sigue procesándose. El estado se actualizará automáticamente.</p>}
          {job.data.status === 'succeeded' && (result.isPending ? <LoadingState label="Cargando texto…"/> : result.isError ? <ErrorState message={readableError(result.error)} onRetry={() => void result.refetch()}/> : <>
            <p>Se procesaron {result.data.pageCount} páginas.</p>
            {result.data.warnings?.map(warning => <p className="muted-text" key={warning}>{warning}</p>)}
            <pre className="ocr-text">{result.data.text || 'El servicio no devolvió texto.'}</pre>
            {result.data.artifact && <Button variant="secondary" disabled={downloadBusy} onClick={() => void download()}><ArrowDownToLine size={17}/> {downloadBusy ? 'Preparando…' : 'Descargar PDF con OCR'}</Button>}
            {downloadError && <p className="form-error" role="alert">{downloadError}</p>}
          </>)}
        </>}
      </div>
    </Card>}
  </div>
}
