import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { lazy, Suspense, useEffect, useState } from 'react'
import { ThemeProvider } from '../providers/ThemeProvider'
import { AuthProvider, useAuth } from '../providers/AuthProvider'
import { UploadProvider } from '../providers/UploadProvider'
import { AppLayout } from '../components/layout/AppLayout'
import { LoadingState } from '../components/ui/StateView'
import { AuthPage } from '../pages/AuthPage'
import { config } from '../lib/config'

const DashboardPage = lazy(() => import('../pages/DashboardPage').then(module => ({ default: module.DashboardPage })))
const DocumentsPage = lazy(() => import('../pages/DocumentsPage').then(module => ({ default: module.DocumentsPage })))
const DocumentDetailPage = lazy(() => import('../pages/DocumentDetailPage').then(module => ({ default: module.DocumentDetailPage })))
const SearchPage = lazy(() => import('../pages/SearchPage').then(module => ({ default: module.SearchPage })))
const OcrPage = lazy(() => import('../pages/OcrPage').then(module => ({ default: module.OcrPage })))
const LegacyOcrPage = lazy(() => import('../pages/LegacyOcrPage').then(module => ({ default: module.LegacyOcrPage })))
const OrganizationPage = lazy(() => import('../pages/OrganizationPage').then(module => ({ default: module.OrganizationPage })))
const TasksPage = lazy(() => import('../pages/TasksPage').then(module => ({ default: module.TasksPage })))
const ProfilePage = lazy(() => import('../pages/ProfilePage').then(module => ({ default: module.ProfilePage })))
const NotFoundPage = lazy(() => import('../pages/NotFoundPage').then(module => ({ default: module.NotFoundPage })))
const MonitoringPage = lazy(() => import('../pages/MonitoringPage').then(module => ({ default: module.MonitoringPage })))

function ProtectedLayout() {
  const { authenticated } = useAuth()
  const location = useLocation()
  if (!authenticated) {
    const returnUrl = encodeURIComponent(location.pathname + location.search)
    return <Navigate to={`/login?returnUrl=${returnUrl}`} replace />
  }
  return <AppLayout />
}

function FeatureUnavailable({ name }: { name: string }) {
  return <div className="page-stack">
    <div className="page-header"><div><h1>{name} no disponible</h1>
      <p>Esta funcionalidad está desactivada temporalmente.</p></div></div>
  </div>
}

function AppRoutes() {
  const { loading, authenticated } = useAuth()
  const navigate = useNavigate()

  useEffect(() => {
    if (authenticated && typeof window !== 'undefined') {
      const returnUrl = sessionStorage.getItem('auth_return_url')
      if (returnUrl && returnUrl !== '/' && returnUrl !== '/login' && returnUrl !== '/register') {
        sessionStorage.removeItem('auth_return_url')
        navigate(returnUrl, { replace: true })
      }
    }
  }, [authenticated, navigate])

  if (loading) return <div className="app-loading"><LoadingState label="Preparando tu espacio..."/></div>

  return <Suspense fallback={<div className="app-loading"><LoadingState label="Abriendo tu espacio..."/></div>}><Routes>
    {/* Public Homepage: shows Dashboard if logged in, or Auth/Landing view if not */}
    {authenticated ? (
      <Route element={<AppLayout />}>
        <Route index element={<DashboardPage />} />
        <Route path="dashboard" element={<DashboardPage />} />
      </Route>
    ) : (
      <Route path="/" element={<AuthPage mode="login" />} />
    )}

    {/* Auth routes */}
    <Route path="/login" element={authenticated ? <Navigate to="/" replace /> : <AuthPage mode="login" />} />
    <Route path="/register" element={authenticated ? <Navigate to="/" replace /> : <AuthPage mode="register" />} />
    <Route path="/auth/callback" element={<AuthPage mode="callback" />} />

    {/* Protected App Routes */}
    <Route element={<ProtectedLayout />}>
      <Route path="documentos" element={<DocumentsPage />} />
      <Route path="bandeja" element={<DocumentsPage mode="inbox" />} />
      <Route path="documentos/:id" element={<DocumentDetailPage />} />
      <Route path="buscar" element={config.features.searchEnabled ? <SearchPage /> : <FeatureUnavailable name="Búsqueda" />} />
      <Route path="ocr" element={config.features.ocrEnabled ? (config.ocrBackend === 'legacy' ? <LegacyOcrPage /> : <OcrPage />) : <FeatureUnavailable name="OCR" />} />
      <Route path="actividad" element={<TasksPage />} />
      <Route path="perfil" element={<ProfilePage />} />
      <Route path="admin" element={<MonitoringPage />} />
      <Route path="monitoreo" element={<Navigate to="/admin" replace />} />
      <Route path="organizacion/:resource" element={<OrganizationPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Route>
  </Routes></Suspense>
}

export function App() {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 30_000, refetchOnWindowFocus: false } } }))
  return <QueryClientProvider client={client}>
    <ThemeProvider><AuthProvider><UploadProvider><BrowserRouter><AppRoutes/></BrowserRouter></UploadProvider></AuthProvider></ThemeProvider>
  </QueryClientProvider>
}
