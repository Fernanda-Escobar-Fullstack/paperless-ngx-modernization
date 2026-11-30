import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { ErrorState, LoadingState } from '../components/ui/StateView'
import { DocumentTable } from '../features/documents/DocumentTable'
import { UploadModal } from '../features/documents/UploadModal'
import { listDocuments, listInboxDocuments, listNamedItems } from '../services/documents'

export function DocumentsPage({ mode = 'library' }: { mode?: 'library' | 'inbox' }) {
  const isInbox = mode === 'inbox'
  const [params, setParams] = useSearchParams()
  const query = (params.get('q') || '').trim()
  const [page, setPage] = useState(1)
  const [showUpload, setShowUpload] = useState(false)
  useEffect(() => setPage(1), [query])
  const docs = useQuery({ queryKey: ['documents', page, 10, query, mode], queryFn: () => isInbox ? listInboxDocuments(page, 10, query) : listDocuments(page, 10, query) })
  const types = useQuery({ queryKey: ['types'], queryFn: () => listNamedItems('document_types') })
  const correspondents = useQuery({ queryKey: ['correspondents'], queryFn: () => listNamedItems('correspondents') })
  const totalPages = Math.max(1, Math.ceil((docs.data?.count || 0) / 10))
  return <div className="page-stack">
    <div className="page-header"><div><p className="section-kicker">{isInbox ? 'PAPERLESS · BANDEJA' : 'BIBLIOTECA'}</p><h1>{isInbox ? 'Bandeja de entrada' : 'Mis documentos'}</h1><p>{isInbox ? 'Revisa los documentos que Paperless aún mantiene en la bandeja.' : 'Consulta, organiza y administra tus archivos.'}</p></div><Button onClick={() => setShowUpload(true)}><Plus size={18}/> Subir documento</Button></div>
    <Card className="document-list-panel">
      <div className="card-header"><div><h2>{query ? 'Resultados de búsqueda' : isInbox ? 'Pendientes de organizar' : 'Todos los documentos'}</h2><p>{docs.data ? `${docs.data.count.toLocaleString('es')} documentos` : 'Cargando biblioteca...'}</p></div>
        {query && <button className="clear-search" onClick={() => { setParams({}); setPage(1) }}><X size={15}/> Limpiar búsqueda</button>}
      </div>
      {query && <p className="search-context">Mostrando resultados para <strong>“{query}”</strong></p>}
      {docs.isPending ? <LoadingState/> : docs.isError ? <ErrorState message="No se pudieron cargar tus documentos." onRetry={() => void docs.refetch()}/> : <DocumentTable documents={docs.data.results} types={types.data || []} correspondents={correspondents.data || []}/>}
      {!docs.isError && !docs.isPending && docs.data.count > 10 && <div className="pagination"><span>Página {page} de {totalPages}</span><div><Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage(n => n - 1)}>Anterior</Button><Button variant="secondary" size="sm" disabled={page >= totalPages} onClick={() => setPage(n => n + 1)}>Siguiente</Button></div></div>}
    </Card>
    <UploadModal open={showUpload} onOpenChange={setShowUpload}/>
  </div>
}
