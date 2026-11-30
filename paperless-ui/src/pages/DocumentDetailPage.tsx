import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, CalendarDays, FileText, Save, Tag, UserRound, Trash2, ClipboardCopy, Check, Eye, AlignLeft } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'
import { ErrorState, LoadingState } from '../components/ui/StateView'
import { deleteDocument, getDocument, getPreview, listNamedItems, updateDocument } from '../services/documents'
import { getPaperlessAccess } from '../services/paperlessAccess'
import { formatDate, readableError } from '../lib/utils'
import { mayDelete, mayEdit } from '../lib/permissions'
import { config } from '../lib/config'

function Preview({ id }: { id: number }) {
  const [url, setUrl] = useState<string>()
  const [error, setError] = useState<string>()
  const [loading, setLoading] = useState(!config.demoMode)
  useEffect(() => {
    if (config.demoMode) return
    let cancelled = false
    let objectUrl: string | undefined
    setLoading(true); setError(undefined)
    getPreview(id).then(blob => {
      if (cancelled) return
      if (!blob.type.includes('pdf') && !blob.type.startsWith('image/')) {
        setError('Este formato no permite vista previa integrada.'); return
      }
      objectUrl = URL.createObjectURL(blob)
      setUrl(objectUrl)
    }).catch(cause => { if (!cancelled) setError(readableError(cause)) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [id])
  if (config.demoMode) return <div className="preview-placeholder"><FileText size={46}/><strong>Vista previa de ejemplo</strong><p>La vista previa no está disponible en esta demostración.</p></div>
  if (loading) return <LoadingState label="Cargando vista previa..."/>
  if (error) return <div className="preview-placeholder"><FileText size={38}/><p>{error}</p></div>
  return url ? <iframe className="pdf-frame" src={url} title={`Vista previa del documento ${id}`}/> : null
}

export function DocumentDetailPage() {
  const id = Number(useParams().id)
  const navigate = useNavigate()
  const client = useQueryClient()
  const valid = Number.isSafeInteger(id) && id > 0
  const doc = useQuery({ queryKey: ['document', id], queryFn: () => getDocument(id), enabled: valid })
  const paperlessAccess = useQuery({ queryKey: ['paperless-access'], queryFn: getPaperlessAccess, staleTime: 5 * 60_000 })
  const types = useQuery({ queryKey: ['types'], queryFn: () => listNamedItems('document_types'), enabled: valid })
  const correspondents = useQuery({ queryKey: ['correspondents'], queryFn: () => listNamedItems('correspondents'), enabled: valid })
  const tags = useQuery({ queryKey: ['tags'], queryFn: () => listNamedItems('tags'), enabled: valid })
  const [title, setTitle] = useState('')
  const [type, setType] = useState(0)
  const [correspondent, setCorrespondent] = useState(0)
  const [selectedTags, setSelectedTags] = useState<number[]>([])
  const [confirmDelete, setConfirmDelete] = useState(false)
  const deleteNavigationTimer = useRef<number | undefined>(undefined)
  const [viewerTab, setViewerTab] = useState<'original' | 'text'>('original')
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (doc.data) {
      setTitle(doc.data.title || '')
      setType(doc.data.document_type || 0)
      setCorrespondent(doc.data.correspondent || 0)
      setSelectedTags(doc.data.tags || [])
    }
  }, [doc.data])
  useEffect(() => () => {
    if (deleteNavigationTimer.current !== undefined) window.clearTimeout(deleteNavigationTimer.current)
  }, [])
  const save = useMutation({
    mutationFn: () => updateDocument(id, { title: title.trim(), document_type: type || null, correspondent: correspondent || null, tags: selectedTags }),
    onSuccess: async (updated) => {
      client.setQueryData(['document', id], updated)
      await client.invalidateQueries({ queryKey: ['documents'] })
    },
  })
  const remove = useMutation({
    mutationFn: () => deleteDocument(id),
    onSuccess: async () => {
      client.removeQueries({ queryKey: ['document', id] })
      await client.invalidateQueries({ queryKey: ['documents'] })
      deleteNavigationTimer.current = window.setTimeout(() => navigate('/documentos', { replace: true }), 650)
    },
  })
  async function copyRecognizedText() {
    if (!doc.data?.content) return
    try {
      await navigator.clipboard.writeText(doc.data.content)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    if (doc.data && mayEdit(doc.data) && title.trim()) save.mutate()
  }
  if (!valid) return <ErrorState message="Identificador de documento inválido."/>
  if (doc.isPending) return <LoadingState label="Cargando detalles..."/>
  if (doc.isError) return <ErrorState message={readableError(doc.error)} onRetry={() => void doc.refetch()}/>
  const document = doc.data
  const editable = mayEdit(document)
  const removable = mayDelete(document, paperlessAccess.data)
  return <div className="page-stack">
    <div className="detail-back"><Link to="/documentos"><ArrowLeft size={17}/> Volver a documentos</Link></div>
    <div className="page-header">
      <div><span className="eyebrow"><FileText size={15}/> DETALLES DEL DOCUMENTO</span><h1>{document.title}</h1><p>Documento #{document.id} · {formatDate(document.added || document.created)}</p></div>
      {removable && <Button variant="danger" onClick={() => setConfirmDelete(true)}><Trash2 size={16}/> Eliminar</Button>}
    </div>
    <div className="details-grid">
      <Card className="preview-card document-reader">
        <div className="card-header document-reader-header">
          <div><h2>Documento</h2><p>Consulta el archivo o el texto reconocido</p></div>
        </div>
        <div
          className="reader-toolbar"
          role="tablist"
          aria-label="Vista del documento"
          onKeyDown={(event) => {
            if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
              event.preventDefault()
              setViewerTab(current => current === 'original' ? 'text' : 'original')
            }
          }}
        >
          <button type="button" role="tab" id="tab-original" aria-controls="reader-original" aria-selected={viewerTab === 'original'} className={`reader-tab ${viewerTab === 'original' ? 'reader-tab-active' : ''}`} onClick={() => setViewerTab('original')}><Eye size={16}/> Original</button>
          <button type="button" role="tab" id="tab-text" aria-controls="reader-text" aria-selected={viewerTab === 'text'} className={`reader-tab ${viewerTab === 'text' ? 'reader-tab-active' : ''}`} onClick={() => setViewerTab('text')}><AlignLeft size={16}/> Texto reconocido</button>
        </div>
        <div role="tabpanel" id="reader-original" aria-labelledby="tab-original" hidden={viewerTab !== 'original'}>{viewerTab === 'original' && <Preview id={id}/>}</div>
        <div role="tabpanel" id="reader-text" aria-labelledby="tab-text" hidden={viewerTab !== 'text'}>
          <div className="reader-text-actions">
            <span>{document.content?.trim() ? 'Texto extraído del documento' : 'Sin texto reconocido disponible'}</span>
            {document.content?.trim() && <Button variant="secondary" size="sm" onClick={() => void copyRecognizedText()}>{copied ? <Check size={15}/> : <ClipboardCopy size={15}/>} {copied ? 'Copiado' : 'Copiar texto'}</Button>}
          </div>
          <div className="reader-paper-surround">
            {document.content?.trim()
              ? <article className="reader-paper" aria-label="Texto reconocido del documento"><pre className="reader-paper-text">{document.content}</pre></article>
              : <div className="reader-empty">Este documento aún no tiene texto reconocido disponible.</div>}
          </div>
          <p className="reader-note">El texto se presenta para facilitar su lectura. El tamaño de letra, las tablas y la distribución pueden diferir del documento original.</p>
        </div>
      </Card>
      <Card className="edit-card"><div className="card-header"><div><h2>Información del documento</h2><p>{editable ? 'Edita los metadatos disponibles' : 'Solo lectura: no tienes permiso de edición'}</p></div></div>
        <form className="form-stack" onSubmit={submit}>
          <fieldset disabled={!editable || save.isPending} className="edit-fieldset">
            <label htmlFor="doc-detail-title">Título<input id="doc-detail-title" value={title} maxLength={500} onChange={event => setTitle(event.target.value)} required/></label>
            <label htmlFor="doc-detail-type"><span><CalendarDays size={15} aria-hidden="true"/> Tipo de documento</span><select id="doc-detail-type" value={type} onChange={event => setType(Number(event.target.value))}><option value={0}>Sin tipo</option>{types.data?.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
            <label htmlFor="doc-detail-correspondent"><span><UserRound size={15} aria-hidden="true"/> Corresponsal</span><select id="doc-detail-correspondent" value={correspondent} onChange={event => setCorrespondent(Number(event.target.value))}><option value={0}>Sin corresponsal</option>{correspondents.data?.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
            <fieldset className="tag-selector"><legend><Tag size={15} aria-hidden="true"/> Etiquetas</legend><div className="tag-options">{tags.data?.map(item => <label className="tag-checkbox" key={item.id}><input type="checkbox" checked={selectedTags.includes(item.id)} onChange={event => setSelectedTags(current => event.target.checked ? [...current, item.id] : current.filter(number => number !== item.id))}/>{item.name}</label>)}</div></fieldset>
          </fieldset>
          {save.isError && <p id="doc-save-error" role="alert" className="form-error">{readableError(save.error)}</p>}
          {save.isSuccess && !save.isPending && <p role="status" className="form-success">Cambios guardados correctamente.</p>}
          {editable && <Button type="submit" disabled={!title.trim() || save.isPending}><Save size={17}/>{save.isPending ? 'Guardando...' : 'Guardar cambios'}</Button>}
        </form>
      </Card>
    </div>

    <ConfirmDialog open={confirmDelete} onOpenChange={setConfirmDelete} name={document.title} working={remove.isPending} success={remove.isSuccess} error={remove.isError ? readableError(remove.error) : undefined} onConfirm={() => remove.mutate()}/>
  </div>
}
