import { CheckCircle2, AlertTriangle, LoaderCircle } from 'lucide-react'
export function StatusBadge({ status }: { status: 'completed' | 'processing' | 'error' }) {
  const states = {
    completed: { label: 'Completado', icon: <CheckCircle2 size={13}/> },
    processing: { label: 'Procesando', icon: <LoaderCircle size={13}/> },
    error: { label: 'Error', icon: <AlertTriangle size={13}/> },
  }
  return <span className={`status-pill ${status}`}>{states[status].icon}{states[status].label}</span>
}
