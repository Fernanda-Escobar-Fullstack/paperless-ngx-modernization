import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { CSSProperties } from 'react'
import { Search, Tags } from 'lucide-react'
import { NavLink, Navigate, useParams } from 'react-router-dom'
import { Card } from '../components/ui/Card'
import { EmptyState, ErrorState, LoadingState } from '../components/ui/StateView'
import { listNamedItems } from '../services/documents'
import type { NamedItem } from '../types/document'

const collections = {
  etiquetas: { resource: 'tags', label: 'Etiquetas', description: 'Agrupa documentos con temas y categorías comunes.' },
  'tipos-documento': { resource: 'document_types', label: 'Tipos de documento', description: 'Clasifica los documentos por su naturaleza.' },
  corresponsales: { resource: 'correspondents', label: 'Corresponsales', description: 'Consulta las personas y organizaciones asociadas a tus documentos.' },
  'rutas-almacenamiento': { resource: 'storage_paths', label: 'Rutas de almacenamiento', description: 'Consulta las reglas de organización y archivado definidas en Paperless.' },
  'campos-personalizados': { resource: 'custom_fields', label: 'Campos personalizados', description: 'Consulta los atributos adicionales disponibles para los documentos.' },
} as const

type CollectionSlug = keyof typeof collections
type NamedResource = (typeof collections)[CollectionSlug]['resource']

function itemColor(color?: string): string | undefined {
  return color && /^#[\da-f]{6}$/i.test(color) ? color : undefined
}

function CatalogRow({ item, resource }: { item: NamedItem; resource: NamedResource }) {
  const color = itemColor(item.color)
  return <li className="catalog-row">
    <span className="catalog-mark" aria-hidden="true" style={color ? { '--catalog-color': color } as CSSProperties : undefined}>
      {resource === 'tags' ? <Tags size={17}/> : item.name.trim().slice(0, 1).toLocaleUpperCase() || '•'}
    </span>
    <span className="catalog-name">{item.name}</span>
    {color && <span className="catalog-color-label"><span aria-hidden="true" style={{ backgroundColor: color }}/>Color</span>}
    <span className="catalog-id">ID {item.id}</span>
  </li>
}

export function OrganizationPage() {
  const { resource: rawResource } = useParams()
  const resource = rawResource as CollectionSlug | undefined
  const collection = resource && Object.hasOwn(collections, resource) ? collections[resource] : undefined
  const [filter, setFilter] = useState('')
  const itemsQuery = useQuery({
    queryKey: ['catalog', collection?.resource],
    queryFn: () => listNamedItems(collection!.resource),
    enabled: Boolean(collection),
  })
  const visibleItems = useMemo(() => {
    const query = filter.trim().toLocaleLowerCase()
    const items = itemsQuery.data ?? []
    return query ? items.filter(item => item.name.toLocaleLowerCase().includes(query)) : items
  }, [filter, itemsQuery.data])

  if (!collection) return <Navigate to="/organizacion/etiquetas" replace />

  return <div className="page-stack">
    <div className="page-header">
      <div><span className="eyebrow"><Tags size={15}/> ORGANIZACIÓN DE PAPERLESS</span><h1>{collection.label}</h1><p>{collection.description}</p></div>
    </div>
    <nav className="catalog-tabs" aria-label="Catálogos de Paperless">
      {(Object.entries(collections) as [CollectionSlug, (typeof collections)[CollectionSlug]][]).map(([slug, item]) =>
        <NavLink key={slug} to={`/organizacion/${slug}`} className={({ isActive }) => `catalog-tab${isActive ? ' catalog-tab-active' : ''}`}>{item.label}</NavLink>,
      )}
    </nav>
    <Card className="catalog-panel">
      <div className="card-header catalog-header">
        <div><h2>{collection.label} disponibles</h2><p>{itemsQuery.data ? `${itemsQuery.data.length.toLocaleString('es')} elementos` : 'Elementos de tu biblioteca'}</p></div>
        <label className="catalog-search"><Search size={16}/><span className="sr-only">Filtrar {collection.label.toLocaleLowerCase()}</span><input value={filter} onChange={event => setFilter(event.target.value)} placeholder={`Filtrar ${collection.label.toLocaleLowerCase()}`}/></label>
      </div>
      {itemsQuery.isPending ? <LoadingState label={`Cargando ${collection.label.toLocaleLowerCase()}...`}/>
        : itemsQuery.isError ? <ErrorState message="No pudimos cargar este catálogo desde Paperless." onRetry={() => void itemsQuery.refetch()}/>
          : visibleItems.length === 0 ? <EmptyState title={filter ? 'No hay coincidencias' : `Aún no hay ${collection.label.toLocaleLowerCase()}`} detail={filter ? 'Prueba con otro término.' : 'Los elementos creados en Paperless aparecerán aquí.'}/>
            : <ul className="catalog-list">{visibleItems.map(item => <CatalogRow key={item.id} item={item} resource={collection.resource}/>)}</ul>}
      <p className="catalog-footnote">Estos catálogos se consultan desde Paperless, que conserva la fuente oficial de sus datos.</p>
    </Card>
  </div>
}
