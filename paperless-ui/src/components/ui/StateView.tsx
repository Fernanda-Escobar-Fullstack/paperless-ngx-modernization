import { AlertCircle, FileSearch, LoaderCircle, WifiOff } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from './Button'

export function LoadingState({ label = 'Cargando documentos...' }: { label?: string }) {
  return <div className="state-view" role="status"><LoaderCircle className="spin" size={28}/><p>{label}</p></div>
}
export function EmptyState({ title = 'No hay documentos', detail, action }: { title?: string; detail?: string; action?: ReactNode }) {
  return <div className="state-view"><FileSearch size={30}/><strong>{title}</strong><p>{detail || 'Prueba con otros filtros o vuelve más tarde.'}</p>{action}</div>
}
export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return <div className="state-view" role="alert"><AlertCircle size={30}/><strong>No pudimos completar la solicitud</strong><p>{message}</p>{onRetry && <Button variant="secondary" onClick={onRetry}>Reintentar</Button>}</div>
}
export function OfflineNotice() {
  return <div className="notice"><WifiOff size={16}/> No pudimos cargar los datos. Comprueba tu conexión.</div>
}
