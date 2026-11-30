import { Link } from 'react-router-dom'
import { ArrowLeft, FileQuestion } from 'lucide-react'
export function NotFoundPage() {
  return <div className="state-view not-found"><FileQuestion size={38}/><h1>Página no encontrada</h1><p>Esta ruta no existe en Codeforce.</p><Link className="text-link" to="/"><ArrowLeft size={16}/> Volver al dashboard</Link></div>
}
