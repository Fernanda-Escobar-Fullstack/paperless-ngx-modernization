import { useQuery } from '@tanstack/react-query'
import { useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, Filter, Search, SlidersHorizontal, X } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { EmptyState, ErrorState, LoadingState } from '../components/ui/StateView'
import { searchDocuments } from '../services/search'
import { listNamedItems } from '../services/documents'
import { formatDate } from '../lib/utils'
import { config } from '../lib/config'
import type { DocumentFilters } from '../types/document'

const pageSize = 10

export function SearchPage() {
  const [url, setUrl] = useSearchParams()
  const query = url.get('q') || ''
  const [text, setText] = useState(query)
  const [page, setPage] = useState(1)
  const [typeId, setTypeId] = useState(0)
  const [correspondentId, setCorrespondentId] = useState(0)
  const [tagIds, setTagIds] = useState<number[]>([])
  const [createdAfter, setCreatedAfter] = useState('')
  const [createdBefore, setCreatedBefore] = useState('')
  const types = useQuery({ queryKey: ['types'], queryFn: () => listNamedItems('document_types') })
  const correspondents = useQuery({ queryKey: ['correspondents'], queryFn: () => listNamedItems('correspondents') })
  const tags = useQuery({ queryKey: ['tags'], queryFn: () => listNamedItems('tags') })

  useEffect(() => setText(query), [query])

  const filters: DocumentFilters = { query, page, pageSize, documentTypeId: typeId || undefined, correspondentId: correspondentId || undefined, tagIds, createdAfter: createdAfter || undefined, createdBefore: createdBefore || undefined }
  const validDates = !createdAfter || !createdBefore || createdAfter <= createdBefore
  const results = useQuery({
    queryKey: ['search', filters], queryFn: () => searchDocuments(filters),
    enabled: Boolean(query.trim()) && validDates,
  })

  function submit(event: FormEvent) { event.preventDefault(); setPage(1); setUrl(text.trim() ? { q: text.trim() } : {}) }
  function clearFilters() { setTypeId(0); setCorrespondentId(0); setTagIds([]); setCreatedAfter(''); setCreatedBefore(''); setPage(1) }
  function toggleTag(id: number) { setPage(1); setTagIds(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id]) }
  return (
    <div className="page-stack search-page">
      <div className="page-header">
        <div>
          <span className="eyebrow"><Search size={15} /> BÚSQUEDA INTELIGENTE</span>
          <h1>Encuentra lo que necesitas</h1>
          <p>Busca documentos por palabras y refina los resultados con filtros.</p>
        </div>
      </div>

      <Card className="search-hero">
        <form className="search-large" onSubmit={submit}>
          <Search size={21} aria-hidden="true" />
          <input
            aria-label="Término de búsqueda"
            value={text}
            onChange={event => setText(event.target.value)}
            maxLength={512}
            placeholder="Por ejemplo: factura, contrato, proveedor..."
          />
          <Button type="submit">Buscar <ArrowRight size={16} /></Button>
        </form>
        <p>{config.searchBackend === 'legacy' ? 'Los resultados se consultan mediante la búsqueda nativa de Paperless.' : 'Los resultados se consultan a través del microservicio Search.'}</p>
      </Card>

      <div className="search-grid">
        <Card className="filter-panel">
          <div className="card-header">
            <div className="search-section-title">
              <h2><SlidersHorizontal size={18} /> Filtros</h2>
              <p>Acota los resultados con los metadatos del documento.</p>
            </div>
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              <X size={15} /> Limpiar
            </Button>
          </div>

          <div className="search-filter-grid">
            <label htmlFor="search-filter-type" className="search-filter-field">
              Tipo de documento
              <select id="search-filter-type" value={typeId} onChange={event => { setTypeId(Number(event.target.value)); setPage(1) }}>
                <option value={0}>Todos</option>
                {types.data?.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
              </select>
            </label>
            <label htmlFor="search-filter-correspondent" className="search-filter-field">
              Corresponsal
              <select id="search-filter-correspondent" value={correspondentId} onChange={event => { setCorrespondentId(Number(event.target.value)); setPage(1) }}>
                <option value={0}>Todos</option>
                {correspondents.data?.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
              </select>
            </label>
            <label htmlFor="search-filter-from" className="search-filter-field">
              Desde
              <input
                id="search-filter-from"
                type="date"
                aria-invalid={!validDates}
                aria-describedby={!validDates ? 'date-range-error' : undefined}
                value={createdAfter}
                onChange={event => { setCreatedAfter(event.target.value); setPage(1) }}
              />
            </label>
            <label htmlFor="search-filter-to" className="search-filter-field">
              Hasta
              <input
                id="search-filter-to"
                type="date"
                aria-invalid={!validDates}
                aria-describedby={!validDates ? 'date-range-error' : undefined}
                value={createdBefore}
                onChange={event => { setCreatedBefore(event.target.value); setPage(1) }}
              />
            </label>
            <fieldset className="search-filter-tags">
              <legend>Etiquetas</legend>
              <div className="tag-options">
                {tags.data?.map(tag => (
                  <label className="tag-checkbox" key={tag.id}>
                    <input type="checkbox" checked={tagIds.includes(tag.id)} onChange={() => toggleTag(tag.id)} />
                    {tag.name}
                  </label>
                ))}
                {tags.isSuccess && tags.data.length === 0 && <span className="search-no-tags">No hay etiquetas disponibles.</span>}
              </div>
            </fieldset>
            {!validDates && <p id="date-range-error" className="form-error search-filter-error" role="alert">La fecha inicial no puede ser posterior a la final.</p>}
          </div>
        </Card>

        <Card className="search-results">
          <div className="card-header">
            <div className="search-section-title">
              <h2><Filter size={18} /> Resultados</h2>
              <p>{results.data?.pagination.total ?? 0} coincidencias</p>
            </div>
          </div>
          {!query.trim() ? (
            <EmptyState title="Empieza una búsqueda" detail="Escribe al menos una palabra para consultar el índice." />
          ) : !validDates ? (
            <EmptyState title="Revisa las fechas" detail="Corrige el rango de fechas antes de buscar." />
          ) : results.isPending ? (
            <LoadingState label="Buscando en los documentos..." />
          ) : results.isError ? (
            <ErrorState message={results.error.message} onRetry={() => void results.refetch()} />
          ) : results.data.items.length === 0 ? (
            <EmptyState title="Sin resultados" detail="Prueba con otras palabras o elimina filtros." />
          ) : (
            <div className="search-result-list">
              {results.data.items.map(hit => (
                <Link to={`/documentos/${hit.documentId}`} className="search-hit" key={hit.documentId}>
                  <span className="search-hit-icon"><Search size={18} /></span>
                  <div className="search-hit-content">
                    <strong>{hit.title}</strong>
                    <p>{hit.snippet || hit.content || 'Sin resumen disponible.'}</p>
                    <span>{formatDate(hit.createdAt || hit.created || hit.updatedAt)} · ID #{hit.documentId}</span>
                  </div>
                  <ArrowRight className="search-hit-arrow" size={18} />
                </Link>
              ))}
            </div>
          )}
          {results.isSuccess && results.data.pagination.totalPages > 1 && (
            <div className="pagination">
              <span>Página {page} de {results.data.pagination.totalPages}</span>
              <div>
                <Button size="sm" variant="secondary" onClick={() => setPage(n => n - 1)} disabled={page === 1}>Anterior</Button>
                <Button size="sm" variant="secondary" onClick={() => setPage(n => n + 1)} disabled={page >= results.data.pagination.totalPages}>Siguiente</Button>
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  )
}
