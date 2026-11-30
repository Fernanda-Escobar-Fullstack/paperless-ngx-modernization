import { Activity, Archive, FileSearch, FileType, FolderOpen, FolderTree, LayoutDashboard, ScanText, SlidersHorizontal, Tag, UsersRound, X, ChartNoAxesCombined } from 'lucide-react'
import { NavLink } from 'react-router-dom'
import { useEffect } from 'react'
import { cn } from '../../lib/utils'
import { config } from '../../lib/config'
import { useAuth } from '../../providers/AuthProvider'

const organizationLinks = [
  { to: '/organizacion/etiquetas', label: 'Etiquetas', icon: Tag },
  { to: '/organizacion/tipos-documento', label: 'Tipos de documento', icon: FileType },
  { to: '/organizacion/corresponsales', label: 'Corresponsales', icon: UsersRound },
  { to: '/organizacion/rutas-almacenamiento', label: 'Rutas de almacenamiento', icon: FolderTree },
  { to: '/organizacion/campos-personalizados', label: 'Campos personalizados', icon: SlidersHorizontal },
]

export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { canOcrExtract, canOcrRead, canMonitor } = useAuth()
  const navLinkClass = ({ isActive }: { isActive: boolean }) => cn('nav-link', isActive && 'active')

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, onClose])

  return <>
    {open && <button className="sidebar-backdrop" aria-label="Cerrar menú" onClick={onClose}/>}
    <aside id="main-sidebar" className={cn('sidebar', open && 'sidebar-open')} aria-label="Navegación principal" aria-modal={open ? 'true' : undefined}>
      <div className="sidebar-brand">
        <NavLink className="sidebar-brand-name" to="/" onClick={onClose}>Codeforce</NavLink>
        <button className="icon-button sidebar-close" aria-label="Cerrar menú" onClick={onClose}><X size={19}/></button>
      </div>
      <nav className="nav-groups" aria-label="Navegación principal">
        <div className="nav-group">
          <p className="nav-group-title">Biblioteca</p>
          <div className="nav-items">
            <NavLink end to="/" onClick={onClose} className={navLinkClass}><LayoutDashboard size={18} strokeWidth={1.8}/>Inicio</NavLink>
            <NavLink to="/documentos" onClick={onClose} className={navLinkClass}><FolderOpen size={18} strokeWidth={1.8}/>Documentos</NavLink>
            <NavLink to="/bandeja" onClick={onClose} className={navLinkClass}><Archive size={18} strokeWidth={1.8}/>Bandeja de entrada</NavLink>
            {config.features.searchEnabled && <NavLink to="/buscar" onClick={onClose} className={navLinkClass}><FileSearch size={18} strokeWidth={1.8}/>Búsqueda</NavLink>}
          </div>
        </div>
        <div className="nav-group">
          <p className="nav-group-title">Procesamiento</p>
          <div className="nav-items">
            {config.features.ocrEnabled && (canOcrExtract || canOcrRead) && <NavLink to="/ocr" onClick={onClose} className={navLinkClass}><ScanText size={18} strokeWidth={1.8}/>OCR</NavLink>}
            <NavLink to="/actividad" onClick={onClose} className={navLinkClass}><Activity size={18} strokeWidth={1.8}/>Tareas Paperless</NavLink>
          </div>
        </div>
        <div className="nav-group">
          <p className="nav-group-title">Organización</p>
          <div className="nav-items">
            {organizationLinks.map(item => <NavLink key={item.to} to={item.to} onClick={onClose} className={({ isActive }) => cn('nav-link nav-link-subtle', isActive && 'active')}>
              <item.icon size={17} strokeWidth={1.8}/>{item.label}
            </NavLink>)}
          </div>
        </div>
        {canMonitor && <div className="nav-group">
          <p className="nav-group-title">Administración</p>
          <div className="nav-items">
            <NavLink to="/admin" onClick={onClose} className={navLinkClass}><ChartNoAxesCombined size={18} strokeWidth={1.8}/>Panel de administración</NavLink>
          </div>
        </div>}
      </nav>
      <div className="sidebar-bottom"><span>Conectado a Paperless</span><small>Gestión documental</small></div>
    </aside>
  </>
}
