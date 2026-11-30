import { CheckCircle2, LoaderCircle, Trash2 } from 'lucide-react'
import { Button } from './Button'
import { Modal } from './Modal'
export function ConfirmDialog({ open, onOpenChange, name, working, success = false, error, onConfirm }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  name: string
  working: boolean
  success?: boolean
  error?: string
  onConfirm: () => void
}) {
  return <Modal open={open} onOpenChange={value => { if (!working && !success) onOpenChange(value) }} title={success ? 'Documento eliminado' : 'Eliminar documento'}>
    <div className="form-stack">
      {success ? <div className="delete-feedback delete-feedback-success" role="status"><span className="delete-feedback-icon"><CheckCircle2 size={23}/></span><div><strong>El documento se eliminó correctamente</strong><p>Volviendo a tu biblioteca…</p></div></div> : <>
        <p>¿Eliminar definitivamente <strong>{name}</strong>? Esta acción no se puede deshacer.</p>
        {working && <div className="delete-feedback delete-feedback-working" role="status"><LoaderCircle className="spin" size={18}/><span>Eliminando documento…</span></div>}
        {error && <p role="alert" className="form-error">{error}</p>}
        <div className="form-actions">
          <Button variant="secondary" disabled={working} onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button variant="danger" disabled={working} onClick={onConfirm}>{working ? <><LoaderCircle className="spin" size={16}/>Eliminando…</> : <><Trash2 size={16}/>Sí, eliminar</>}</Button>
        </div>
      </>}
    </div>
  </Modal>
}
