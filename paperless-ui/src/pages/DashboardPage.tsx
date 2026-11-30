import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Activity, Archive, ArrowRight, FileSearch, FolderOpen, Plus, ScanText, FileText, Tags, UsersRound, Shapes } from 'lucide-react'
import { Link } from 'react-router-dom'
import { listDocuments, listNamedItems } from '../services/documents'
import { useAuth } from '../providers/AuthProvider'
import { DocumentTable } from '../features/documents/DocumentTable'
import { UploadModal } from '../features/documents/UploadModal'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { ErrorState, LoadingState } from '../components/ui/StateView'

function MetricCard({ label, value, detail, icon: Icon, tone }: {
  label: string
  value: string
  detail: string
  icon: typeof FileText
  tone: 'blue' | 'teal' | 'amber' | 'green'
}) {
  return <Card className={`metric-card metric-${tone}`}>
    <div className="metric-heading"><span className="metric-icon"><Icon size={19}/></span><span>{label}</span></div>
    <strong>{value}</strong>
    <small>{detail}</small>
  </Card>
}

export function DashboardPage() {
  const { name, canOcrExtract, canOcrRead } = useAuth()
  const [showUpload, setShowUpload] = useState(false)
  const docs = useQuery({ queryKey: ['documents', 1, 5, ''], queryFn: () => listDocuments(1, 5) })
  const types = useQuery({ queryKey: ['types'], queryFn: () => listNamedItems('document_types') })
  const correspondents = useQuery({ queryKey: ['correspondents'], queryFn: () => listNamedItems('correspondents') })
  const tags = useQuery({ queryKey: ['tags'], queryFn: () => listNamedItems('tags') })
  const number = (value?: number) => value === undefined ? '—' : value.toLocaleString('es')

  return <div className="page-stack dashboard-page">
    <section className="dashboard-welcome" aria-labelledby="dashboard-title">
      <div className="welcome-copy">
        <p className="welcome-eyebrow">CODEFORCE <span/> ESPACIO DOCUMENTAL</p>
        <h1 id="dashboard-title">Hola, {name}</h1>
        <p>Todo tu archivo, organizado en un solo lugar.</p>
        <div className="welcome-actions">
          <Button onClick={() => setShowUpload(true)}><Plus size={18}/> Subir documento</Button>
          <Link to="/buscar" className="welcome-secondary">Buscar en mi archivo <ArrowRight size={16}/></Link>
        </div>
      </div>
      <div className="welcome-aside" aria-hidden="true">
        <div className="welcome-file-stack"><span><FileText size={22}/></span><span><FileSearch size={22}/></span><span><ScanText size={22}/></span></div>
        <small>Biblioteca · Búsqueda · OCR</small>
      </div>
    </section>

    <section className="dashboard-metrics" aria-labelledby="metrics-title">
      <div className="dashboard-section-heading"><div><p className="section-kicker">VISTA GENERAL</p><h2 id="metrics-title">Tu biblioteca en cifras</h2></div><Link className="text-link" to="/documentos">Abrir biblioteca <ArrowRight size={16}/></Link></div>
      <div className="stats-grid">
        <MetricCard label="Documentos" value={number(docs.data?.count)} detail="Archivos guardados" icon={FileText} tone="blue"/>
        <MetricCard label="Tipos de documento" value={number(types.data?.length)} detail="Categorías disponibles" icon={Shapes} tone="teal"/>
        <MetricCard label="Corresponsales" value={number(correspondents.data?.length)} detail="Contactos organizados" icon={UsersRound} tone="amber"/>
        <MetricCard label="Etiquetas" value={number(tags.data?.length)} detail="Formas de clasificar" icon={Tags} tone="green"/>
      </div>
    </section>

    <section className="dashboard-lower-grid" aria-label="Actividad y accesos">
      <Card className="recent-card dashboard-recent">
        <div className="card-header"><div><p className="section-kicker">ACTIVIDAD</p><h2>Documentos recientes</h2><p>Los últimos archivos añadidos a tu biblioteca</p></div><Link className="text-link" to="/documentos">Ver todos <ArrowRight size={16}/></Link></div>
        {docs.isPending ? <LoadingState/> : docs.isError ? <ErrorState message="No se pudieron cargar tus documentos." onRetry={() => void docs.refetch()}/> : <DocumentTable documents={docs.data.results} types={types.data || []} correspondents={correspondents.data || []} compact/>}
      </Card>
      <Card className="dashboard-tools">
        <div className="card-header"><div><p className="section-kicker">HERRAMIENTAS</p><h2>Continúa con tu trabajo</h2><p>Accesos a los servicios conectados</p></div></div>
        <div className="tool-links">
          <Link className="tool-link" to="/documentos"><span className="tool-icon tool-icon-blue"><FolderOpen size={19}/></span><span><strong>Biblioteca</strong><small>Revisa y administra tus documentos</small></span><ArrowRight size={16}/></Link>
          <Link className="tool-link" to="/bandeja"><span className="tool-icon tool-icon-green"><Archive size={19}/></span><span><strong>Bandeja de entrada</strong><small>Revisa documentos pendientes de organizar</small></span><ArrowRight size={16}/></Link>
          <Link className="tool-link" to="/buscar"><span className="tool-icon tool-icon-teal"><FileSearch size={19}/></span><span><strong>Búsqueda</strong><small>Encuentra información en tu archivo</small></span><ArrowRight size={16}/></Link>
          {(canOcrExtract || canOcrRead) && <Link className="tool-link" to="/ocr"><span className="tool-icon tool-icon-amber"><ScanText size={19}/></span><span><strong>Procesamiento OCR</strong><small>Consulta trabajos y texto extraído</small></span><ArrowRight size={16}/></Link>}
          <Link className="tool-link" to="/actividad"><span className="tool-icon tool-icon-blue"><Activity size={19}/></span><span><strong>Tareas Paperless</strong><small>Consulta el estado del procesamiento legacy</small></span><ArrowRight size={16}/></Link>
          <Link className="tool-link" to="/organizacion/etiquetas"><span className="tool-icon tool-icon-green"><Tags size={19}/></span><span><strong>Organización</strong><small>Explora etiquetas y catálogos</small></span><ArrowRight size={16}/></Link>
        </div>
        <p className="dashboard-source-note">Paperless conserva tus documentos y catálogos. OCR y Search amplían el flujo desde esta interfaz.</p>
      </Card>
    </section>
    <UploadModal open={showUpload} onOpenChange={setShowUpload}/>
  </div>
}
