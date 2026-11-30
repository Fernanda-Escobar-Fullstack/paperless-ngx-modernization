import { FileText, Eye } from 'lucide-react'
import { Link } from 'react-router-dom'
import { formatDate } from '../../lib/utils'
import type { Document, NamedItem } from '../../types/document'
import { EmptyState } from '../../components/ui/StateView'

export function DocumentTable({ documents, types, correspondents, compact = false }: { documents: Document[]; types: NamedItem[]; correspondents: NamedItem[]; compact?: boolean }) {
  if (documents.length === 0) return <EmptyState detail="Todavía no hay documentos para mostrar."/>
  const typeName = (id?: number | null) => types.find(item => item.id === id)?.name || 'Sin tipo'
  const correspondentName = (id?: number | null) => correspondents.find(item => item.id === id)?.name || '—'
  return <div className="table-scroll" tabIndex={0} role="region" aria-label="Tabla de documentos">
    <table className="data-table">
      <caption className="sr-only">Listado de documentos</caption>
      <thead><tr><th scope="col">Documento</th><th scope="col">Fecha</th><th scope="col">Tipo</th>{!compact && <th scope="col">Corresponsal</th>}<th scope="col" className="actions-cell">Acciones</th></tr></thead>
      <tbody>{documents.map(doc => <tr key={doc.id}>
        <td><Link className="document-name" to={`/documentos/${doc.id}`}><span className="document-icon"><FileText size={17} aria-hidden="true"/></span><span className="document-title"><strong>{doc.title || `Documento #${doc.id}`}</strong><small>#{doc.id}{doc.page_count ? ` · ${doc.page_count} pág.` : ''}</small></span></Link></td>
        <td className="muted-text">{formatDate(doc.created || doc.added)}</td>
        <td><span className="type-pill">{typeName(doc.document_type)}</span></td>
        {!compact && <td className="muted-text">{correspondentName(doc.correspondent)}</td>}
        <td className="actions-cell"><Link to={`/documentos/${doc.id}`} aria-label={`Ver ${doc.title || `Documento #${doc.id}`}`} className="icon-button"><Eye size={17} aria-hidden="true"/></Link></td>
      </tr>)}</tbody>
    </table>
  </div>
}
