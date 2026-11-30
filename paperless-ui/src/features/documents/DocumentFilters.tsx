import { FilterX, Search } from 'lucide-react'
import type { NamedItem } from '../../types/document'
import { Button } from '../../components/ui/Button'

export function DocumentFilters({ value, onChange, types, correspondents, onReset }: {
  value: { query: string; typeId: number; correspondentId: number }; onChange: (value: { query: string; typeId: number; correspondentId: number }) => void
  types: NamedItem[]; correspondents: NamedItem[]; onReset: () => void
}) {
  return <div className="filter-row">
    <label className="filter-search"><Search size={18}/><input aria-label="Filtrar documentos" placeholder="Buscar por título o contenido..." value={value.query} onChange={e => onChange({ ...value, query: e.target.value })}/></label>
    <select aria-label="Filtrar por tipo" value={value.typeId} onChange={e => onChange({ ...value, typeId: Number(e.target.value) })}>
      <option value={0}>Todos los tipos</option>{types.map(type => <option value={type.id} key={type.id}>{type.name}</option>)}
    </select>
    <select aria-label="Filtrar por corresponsal" value={value.correspondentId} onChange={e => onChange({ ...value, correspondentId: Number(e.target.value) })}>
      <option value={0}>Todos los corresponsales</option>{correspondents.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
    </select>
    <Button variant="ghost" onClick={onReset}><FilterX size={17}/> Limpiar</Button>
  </div>
}
