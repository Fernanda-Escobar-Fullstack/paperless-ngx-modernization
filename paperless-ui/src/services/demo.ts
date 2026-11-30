import type { Document, NamedItem, Paginated, SearchHit, SearchResponse } from '../types/document'

export const demoTypes: NamedItem[] = [
  { id: 1, name: 'Factura' }, { id: 2, name: 'Contrato' },
  { id: 3, name: 'Reporte' }, { id: 4, name: 'Póliza' },
]
export const demoCorrespondents: NamedItem[] = [
  { id: 1, name: 'Acme Ltd.' }, { id: 2, name: 'Proveedores' },
  { id: 3, name: 'Banco Central' },
]
export const demoTags: NamedItem[] = [
  { id: 1, name: 'Importante', color: '#0ea5e9' },
  { id: 2, name: 'Contabilidad', color: '#38bdf8' },
  { id: 3, name: 'Revisión', color: '#a78bfa' },
]
export const demoStoragePaths: NamedItem[] = [
  { id: 1, name: 'Archivo general' }, { id: 2, name: 'Finanzas' },
]
export const demoCustomFields: NamedItem[] = [
  { id: 1, name: 'Número de referencia' }, { id: 2, name: 'Área responsable' },
]

const seed: Document[] = [
  { user_can_change: true, id: 101, title: 'Factura de servicios - octubre', created: '2026-10-26', added: '2026-10-27', document_type: 1, correspondent: 1, tags: [1,2], mime_type: 'application/pdf', page_count: 2, content: 'Factura mensual de servicios de software y soporte técnico.' },
  { user_can_change: true, id: 102, title: 'Contrato de proveedor', created: '2026-10-21', added: '2026-10-22', document_type: 2, correspondent: 2, tags: [1,3], mime_type: 'application/pdf', page_count: 12, content: 'Acuerdo de prestación de servicios con el proveedor.' },
  { user_can_change: true, id: 103, title: 'Reporte financiero Q3', created: '2026-10-17', added: '2026-10-18', document_type: 3, correspondent: 3, tags: [2], mime_type: 'application/pdf', page_count: 8, content: 'Reporte trimestral con ingresos, gastos y resultados.' },
  { user_can_change: true, id: 104, title: 'Póliza de seguro', created: '2026-10-04', added: '2026-10-05', document_type: 4, correspondent: 1, tags: [3], mime_type: 'application/pdf', page_count: 4, content: 'Cobertura anual para activos y equipos.' },
  { user_can_change: true, is_in_inbox: true, id: 105, title: 'Factura de equipos', created: '2026-09-29', added: '2026-09-30', document_type: 1, correspondent: 2, tags: [2], mime_type: 'application/pdf', page_count: 1, content: 'Compra de equipos de oficina.' },
  { user_can_change: true, id: 106, title: 'Contrato de mantenimiento', created: '2026-09-22', added: '2026-09-23', document_type: 2, correspondent: 1, tags: [1], mime_type: 'application/pdf', page_count: 5, content: 'Condiciones de mantenimiento y soporte informático.' },
  { user_can_change: true, id: 107, title: 'Resumen administrativo', created: '2026-09-14', added: '2026-09-15', document_type: 3, correspondent: 3, tags: [], mime_type: 'application/pdf', page_count: 3, content: 'Resumen de operaciones administrativas.' },
  { user_can_change: true, id: 108, title: 'Factura de internet', created: '2026-08-28', added: '2026-08-29', document_type: 1, correspondent: 2, tags: [2,3], mime_type: 'application/pdf', page_count: 1, content: 'Servicio de conectividad de internet.' },
]

let documents = [...seed]

function delay<T>(data: T): Promise<T> {
  return new Promise(resolve => setTimeout(() => resolve(data), 160))
}

export function demoList(page: number, pageSize: number, query = ''): Promise<Paginated<Document>> {
  const found = documents.filter(d => !query || `${d.title} ${d.content}`.toLowerCase().includes(query.toLowerCase()))
  const start = (page - 1) * pageSize
  return delay({ count: found.length, results: found.slice(start, start + pageSize), next: start + pageSize < found.length ? 'next' : null, previous: page > 1 ? 'previous' : null })
}

export function demoInboxList(page: number, pageSize: number, query = ''): Promise<Paginated<Document>> {
  const found = documents.filter(document => document.is_in_inbox === true && (!query || `${document.title} ${document.content || ''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())))
  const start = (page - 1) * pageSize
  return delay({ count: found.length, results: found.slice(start, start + pageSize), next: start + pageSize < found.length ? 'next' : null, previous: page > 1 ? 'previous' : null })
}

export async function demoGet(id: number) {
  const result = documents.find(doc => doc.id === id)
  if (!result) throw new Error('Documento no encontrado.')
  return delay(result)
}

export async function demoUpdate(id: number, values: Partial<Document>) {
  documents = documents.map(doc => doc.id === id ? { ...doc, ...values } : doc)
  return demoGet(id)
}

export async function demoSearch(query: string, page: number, pageSize: number, filter?: { documentTypeId?: number; tagIds: number[]; correspondentId?: number; createdAfter?: string; createdBefore?: string }): Promise<SearchResponse> {
  const results = documents.filter(d => {
    if (!`${d.title} ${d.content}`.toLowerCase().includes(query.toLowerCase())) return false
    if (filter?.documentTypeId && d.document_type !== filter.documentTypeId) return false
    if (filter?.correspondentId && d.correspondent !== filter.correspondentId) return false
    if (filter?.tagIds.length && !filter.tagIds.every(id => d.tags?.includes(id))) return false
    if (filter?.createdAfter && (d.created || '') < filter.createdAfter) return false
    if (filter?.createdBefore && (d.created || '') > filter.createdBefore) return false
    return true
  })
  const items: SearchHit[] = results.slice((page - 1) * pageSize, page * pageSize).map(d => ({
    documentId: d.id, title: d.title, snippet: d.content, score: 1,
    documentTypeId: d.document_type, correspondentId: d.correspondent,
    tagIds: d.tags, createdAt: d.created, updatedAt: d.added || d.created,
  }))
  return delay({ items, pagination: { page, limit: pageSize, total: results.length, totalPages: Math.ceil(results.length / pageSize) } })
}

export async function demoDelete(id: number): Promise<void> {
  if (!documents.some(document => document.id === id)) throw new Error('Documento no encontrado.')
  documents = documents.filter(document => document.id !== id)
  await delay(undefined)
}
