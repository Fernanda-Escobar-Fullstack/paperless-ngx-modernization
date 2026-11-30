import { Outlet } from 'react-router-dom'
import { useState } from 'react'
import { config } from '../../lib/config'
import { Sidebar } from './Sidebar'
import { Header } from './Header'
import { UploadTray } from '../upload/UploadTray'

export function AppLayout() {
  const [menuOpen, setMenuOpen] = useState(false)
  return <div className="app-shell">
    <a href="#main-content" className="skip-link">Saltar al contenido principal</a>
    <Sidebar open={menuOpen} onClose={() => setMenuOpen(false)}/>
    <div className="app-main">
      <Header onMenu={() => setMenuOpen(true)} menuOpen={menuOpen}/>
      {config.demoMode && <div className="demo-banner">Vista de demostración. Los documentos mostrados son ejemplos.</div>}
      <main id="main-content" tabIndex={-1} className="content"><UploadTray/><Outlet/></main>
    </div>
  </div>
}
