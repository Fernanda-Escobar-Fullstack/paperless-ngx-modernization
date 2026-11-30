import { LogOut, Menu, Moon, Search, Sun } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useTheme } from '../../providers/ThemeProvider'
import { useAuth } from '../../providers/AuthProvider'

export function Header({ onMenu, menuOpen = false }: { onMenu: () => void; menuOpen?: boolean }) {
  const { theme, toggleTheme } = useTheme()
  const { name, logout } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  useEffect(() => {
    const isSearchPage = location.pathname === '/documentos' || location.pathname === '/buscar'
    setQuery(isSearchPage ? new URLSearchParams(location.search).get('q') || '' : '')
  }, [location.pathname, location.search])
  function submit(event: FormEvent) {
    event.preventDefault()
    const term = query.trim()
    navigate(term ? `/buscar?q=${encodeURIComponent(term)}` : '/buscar')
  }
  return <header className="topbar">
    <button className="icon-button mobile-menu" aria-label="Abrir menú" aria-expanded={menuOpen} aria-controls="main-sidebar" onClick={onMenu}><Menu size={21}/></button>
    <form className="global-search" role="search" onSubmit={submit}>
      <Search size={18} aria-hidden="true"/>
      <input aria-label="Buscar documentos" value={query} onChange={event => setQuery(event.target.value)} placeholder="Buscar en tu archivo" />
      <kbd>Enter</kbd>
    </form>
    <div className="topbar-actions">
      <button className="icon-button theme-toggle" aria-label={`Cambiar a modo ${theme === 'light' ? 'oscuro' : 'claro'}`} title="Cambiar tema" onClick={toggleTheme}>{theme === 'light' ? <Moon size={18}/> : <Sun size={18}/>}</button>
      <Link className="header-profile-link" to="/perfil" aria-label={`Ver el perfil de ${name}`} title="Mi perfil">
        <span className="header-avatar" aria-hidden="true">{name.trim().slice(0, 1).toUpperCase()}</span>
        <span className="header-username">{name}</span>
      </Link>
      <button className="icon-button signout" title="Cerrar sesión" aria-label="Cerrar sesión" onClick={() => void logout()}><LogOut size={18}/></button>
    </div>
  </header>
}
