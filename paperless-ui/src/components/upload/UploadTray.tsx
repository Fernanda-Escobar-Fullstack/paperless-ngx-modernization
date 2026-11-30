import { AlertCircle, CheckCircle2, Clock3, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useUploads, type UploadItem } from '../../providers/UploadProvider'

function UploadRow({ item, dismiss }: { item: UploadItem; dismiss: (id: string) => void }) {
  const busy = item.phase === 'uploading' || item.phase === 'processing'
  return <div className={`upload-item upload-${item.phase}`}>
    <span className="upload-status-icon" aria-hidden="true">{item.phase === 'completed' ? <CheckCircle2 size={19}/> : item.phase === 'error' ? <AlertCircle size={19}/> : <Clock3 size={19}/>}</span>
    <div className="upload-item-content">
      <div className="upload-item-heading"><strong title={item.name}>{item.name}</strong><span>{item.phase === 'uploading' && item.progress > 0 ? `${item.progress}%` : item.phase === 'completed' ? 'Listo' : item.phase === 'error' ? 'Error' : item.phase === 'unverified' ? 'Pendiente de confirmar' : 'En curso'}</span></div>
      <p role={item.phase === 'error' ? 'alert' : undefined}>{item.message} {item.phase === 'completed' && item.documentId ? <Link to={`/documentos/${item.documentId}`}>Ver documento</Link> : null}</p>
      {busy && <div className={`upload-bar ${item.phase === 'processing' ? 'upload-bar-indeterminate' : ''}`} role={item.phase === 'uploading' ? 'progressbar' : undefined} aria-label={item.phase === 'uploading' ? `Subida de ${item.name}` : undefined} aria-valuemin={item.phase === 'uploading' ? 0 : undefined} aria-valuemax={item.phase === 'uploading' ? 100 : undefined} aria-valuenow={item.phase === 'uploading' ? item.progress : undefined}><div className="upload-bar-fill" style={item.phase === 'uploading' ? { width: `${item.progress}%` } : undefined}/></div>}
      {!busy && <div className="upload-bar upload-bar-finished"><div className="upload-bar-fill"/></div>}
    </div>
    {!busy && <button className="icon-button" onClick={() => dismiss(item.id)} aria-label={`Ocultar ${item.name}`}><X size={16}/></button>}
  </div>
}

export function UploadTray() {
  const { items, dismiss } = useUploads()
  if (!items.length) return null
  return <section className="upload-tray" aria-label="Estado de tus documentos">
    <div className="upload-tray-header"><h2>Actividad de documentos</h2><span>{items.length} {items.length === 1 ? 'archivo' : 'archivos'}</span></div>
    <div className="upload-tray-list">{items.map(item => <UploadRow key={item.id} item={item} dismiss={dismiss}/>)}</div>
  </section>
}
