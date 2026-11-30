import { useState, type FormEvent } from 'react'
import { Upload } from 'lucide-react'
import { Modal } from '../../components/ui/Modal'
import { Button } from '../../components/ui/Button'
import { useUploads } from '../../providers/UploadProvider'

export function UploadModal({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [files, setFiles] = useState<File[]>([])
  const [dragActive, setDragActive] = useState(false)
  const { uploadFiles } = useUploads()
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!files.length) return
    uploadFiles(files)
    setFiles([])
    onOpenChange(false)
  }
  return <Modal open={open} onOpenChange={onOpenChange} title="Subir documentos">
    <form className="form-stack" onSubmit={submit}>
      <label className={`upload-zone${dragActive ? ' upload-zone-active' : ''}${files.length ? ' upload-zone-selected' : ''}`}
        onDragEnter={event => { event.preventDefault(); setDragActive(true) }}
        onDragOver={event => event.preventDefault()}
        onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragActive(false) }}
        onDrop={event => { event.preventDefault(); setDragActive(false); setFiles(Array.from(event.dataTransfer.files)) }}>
        <Upload className="upload-zone-icon" size={23} strokeWidth={1.7}/>
        <strong>{files.length === 0 ? 'Seleccionar archivos' : files.length === 1 ? files[0].name : `${files.length} archivos seleccionados`}</strong>
        <small>{dragActive ? 'Suelta los archivos para añadirlos' : 'Arrastra aquí o selecciona archivos desde tu equipo.'}</small>
        <input type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.webp,.doc,.docx" onChange={event => setFiles(Array.from(event.target.files || []))}/>
      </label>
      {files.length > 0 && <p key={files.map(file => file.name).join('|')} className="upload-selection-summary" role="status">{files.length} {files.length === 1 ? 'archivo listo' : 'archivos listos'} para subir</p>}
      <p className="helper">Verás el progreso de la carga y la confirmación del procesamiento en esta página.</p>
      <div className="form-actions"><Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>Cancelar</Button><Button type="submit" disabled={!files.length}>Subir {files.length > 1 ? `${files.length} documentos` : 'documento'}</Button></div>
    </form>
  </Modal>
}
