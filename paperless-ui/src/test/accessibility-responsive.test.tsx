import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AppLayout } from '../components/layout/AppLayout'
import { Header } from '../components/layout/Header'
import { Sidebar } from '../components/layout/Sidebar'
import { DocumentTable } from '../features/documents/DocumentTable'
import { SearchPage } from '../pages/SearchPage'
import { DocumentDetailPage } from '../pages/DocumentDetailPage'
import { ThemeProvider } from '../providers/ThemeProvider'
import { UploadProvider } from '../providers/UploadProvider'
import * as authProvider from '../providers/AuthProvider'
import * as documentsService from '../services/documents'
import * as paperlessAccessService from '../services/paperlessAccess'

describe('US-21: Responsive Design and Accessibility (a11y)', () => {
  let queryClient: QueryClient

  beforeEach(() => {
    vi.restoreAllMocks()
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: 0 },
      },
    })

    // Mock auth state
    vi.spyOn(authProvider, 'useAuth').mockReturnValue({
      user: { id: 1, username: 'architect', is_superuser: true },
      name: 'Senior Architect',
      token: 'valid-token',
      logout: vi.fn(),
      canOcrExtract: true,
      canOcrRead: true,
      canMonitor: false,
    } as unknown as ReturnType<typeof authProvider.useAuth>)

    // Mock permissions
    vi.spyOn(paperlessAccessService, 'getPaperlessAccess').mockResolvedValue({
      user: { id: 1, is_superuser: true },
      permissions: ['delete_document', 'change_document'],
    })

    // Mock catalogs
    vi.spyOn(documentsService, 'listNamedItems').mockResolvedValue([
      { id: 1, name: 'Factura' },
      { id: 2, name: 'Contrato' },
    ])

    // Mock preview blob and window URLs
    globalThis.URL.createObjectURL = vi.fn().mockReturnValue('blob:http://localhost/mock-file')
    globalThis.URL.revokeObjectURL = vi.fn()
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  describe('AC1 & AC2: Landmarks, Skip Link, and Keyboard Navigation', () => {
    it('provee enlace de salto directo (skip link) hacia el contenido principal con tabIndex=-1', () => {
      render(
        <QueryClientProvider client={queryClient}>
          <UploadProvider>
            <ThemeProvider>
              <MemoryRouter initialEntries={['/']}>
                <AppLayout />
              </MemoryRouter>
            </ThemeProvider>
          </UploadProvider>
        </QueryClientProvider>
      )

      const skipLink = screen.getByRole('link', { name: /Saltar al contenido principal/i })
      expect(skipLink).toBeInTheDocument()
      expect(skipLink).toHaveAttribute('href', '#main-content')

      const mainLandmark = screen.getByRole('main')
      expect(mainLandmark).toHaveAttribute('id', 'main-content')
      expect(mainLandmark).toHaveAttribute('tabindex', '-1')
    })

    it('el menú lateral móvil (sidebar) soporta cierre mediante la tecla Escape', () => {
      const handleClose = vi.fn()
      render(
        <MemoryRouter initialEntries={['/']}>
          <Sidebar open={true} onClose={handleClose} />
        </MemoryRouter>
      )

      const sidebar = screen.getByRole('complementary', { name: /Navegación principal/i })
      expect(sidebar).toHaveAttribute('id', 'main-sidebar')
      expect(sidebar).toHaveAttribute('aria-modal', 'true')

      // Disparar Escape
      fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' })
      expect(handleClose).toHaveBeenCalledTimes(1)
    })

    it('el botón de menú móvil en el Header expone los atributos aria-expanded y aria-controls', () => {
      const handleMenu = vi.fn()
      const { rerender } = render(
        <ThemeProvider>
          <MemoryRouter>
            <Header onMenu={handleMenu} menuOpen={false} />
          </MemoryRouter>
        </ThemeProvider>
      )

      const menuBtn = screen.getByRole('button', { name: /Abrir menú/i })
      expect(menuBtn).toHaveAttribute('aria-expanded', 'false')
      expect(menuBtn).toHaveAttribute('aria-controls', 'main-sidebar')

      rerender(
        <ThemeProvider>
          <MemoryRouter>
            <Header onMenu={handleMenu} menuOpen={true} />
          </MemoryRouter>
        </ThemeProvider>
      )
      expect(menuBtn).toHaveAttribute('aria-expanded', 'true')
    })

    it('la barra de herramientas del lector de documentos permite cambiar pestañas con las flechas del teclado', async () => {
      vi.spyOn(documentsService, 'getDocument').mockResolvedValue({
        id: 42,
        title: 'Documento de auditoría',
        content: 'Contenido extraído para pruebas de accesibilidad.',
        created: '2026-03-01',
      } as unknown as Awaited<ReturnType<typeof documentsService.getDocument>>)
      vi.spyOn(documentsService, 'getPreview').mockResolvedValue(new Blob(['test'], { type: 'application/pdf' }))

      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/documentos/42']}>
            <Routes>
              <Route path="/documentos/:id" element={<DocumentDetailPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      )

      await waitFor(() => {
        expect(screen.getByRole('tablist', { name: 'Vista del documento' })).toBeInTheDocument()
      })

      const originalTab = screen.getByRole('tab', { name: /Original/i })
      const textTab = screen.getByRole('tab', { name: /Texto reconocido/i })

      expect(originalTab).toHaveAttribute('aria-selected', 'true')
      expect(textTab).toHaveAttribute('aria-selected', 'false')

      // Navegar con flecha derecha
      fireEvent.keyDown(screen.getByRole('tablist'), { key: 'ArrowRight' })
      expect(textTab).toHaveAttribute('aria-selected', 'true')

      // Navegar con flecha izquierda
      fireEvent.keyDown(screen.getByRole('tablist'), { key: 'ArrowLeft' })
      expect(originalTab).toHaveAttribute('aria-selected', 'true')
    })
  })

  describe('AC3: Accessible Labels on Form Controls and Interactive Elements', () => {
    it('los filtros de SearchPage tienen etiquetas accesibles vinculadas por id y htmlFor', async () => {
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/buscar']}>
            <SearchPage />
          </MemoryRouter>
        </QueryClientProvider>
      )

      expect(screen.getByLabelText(/Término de búsqueda/i)).toHaveAttribute('aria-label', 'Término de búsqueda')

      const typeSelect = screen.getByLabelText(/Tipo de documento/i)
      expect(typeSelect).toHaveAttribute('id', 'search-filter-type')

      const correspondentSelect = screen.getByLabelText(/Corresponsal/i)
      expect(correspondentSelect).toHaveAttribute('id', 'search-filter-correspondent')

      const fromDate = screen.getByLabelText(/Desde/i)
      expect(fromDate).toHaveAttribute('id', 'search-filter-from')

      const toDate = screen.getByLabelText(/Hasta/i)
      expect(toDate).toHaveAttribute('id', 'search-filter-to')
    })

    it('los campos del formulario de DocumentDetailPage están explícitamente asociados a sus labels', async () => {
      vi.spyOn(documentsService, 'getDocument').mockResolvedValue({
        id: 10,
        title: 'Presupuesto 2026',
        created: '2026-01-01',
        user_can_change: true,
      } as unknown as Awaited<ReturnType<typeof documentsService.getDocument>>)
      vi.spyOn(documentsService, 'getPreview').mockResolvedValue(new Blob(['test'], { type: 'application/pdf' }))

      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/documentos/10']}>
            <Routes>
              <Route path="/documentos/:id" element={<DocumentDetailPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      )

      await waitFor(() => {
        expect(screen.getByLabelText(/Título/i)).toHaveAttribute('id', 'doc-detail-title')
        expect(screen.getByLabelText(/Tipo de documento/i)).toHaveAttribute('id', 'doc-detail-type')
        expect(screen.getByLabelText(/Corresponsal/i)).toHaveAttribute('id', 'doc-detail-correspondent')
      })
    })

    it('los botones de alternancia de tema y acciones tienen nombres accesibles claros', () => {
      render(
        <ThemeProvider>
          <MemoryRouter>
            <Header onMenu={vi.fn()} />
          </MemoryRouter>
        </ThemeProvider>
      )

      const themeBtn = screen.getByRole('button', { name: /Cambiar a modo oscuro/i })
      expect(themeBtn).toBeInTheDocument()

      fireEvent.click(themeBtn)
      expect(screen.getByRole('button', { name: /Cambiar a modo claro/i })).toBeInTheDocument()
    })
  })

  describe('AC4 & AC5: Visual Contrast, Focus Indicators, and Validation Messages', () => {
    it('las alertas de validación de fechas exponen role="alert" y vinculan aria-invalid y aria-describedby', async () => {
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/buscar']}>
            <SearchPage />
          </MemoryRouter>
        </QueryClientProvider>
      )

      const fromInput = screen.getByLabelText(/Desde/i)
      const toInput = screen.getByLabelText(/Hasta/i)

      // Rango inválido
      fireEvent.change(fromInput, { target: { value: '2026-12-31' } })
      fireEvent.change(toInput, { target: { value: '2026-01-01' } })

      const errorAlert = screen.getByRole('alert')
      expect(errorAlert).toBeInTheDocument()
      expect(errorAlert).toHaveAttribute('id', 'date-range-error')
      expect(errorAlert).toHaveTextContent('La fecha inicial no puede ser posterior a la final.')

      expect(fromInput).toHaveAttribute('aria-invalid', 'true')
      expect(fromInput).toHaveAttribute('aria-describedby', 'date-range-error')
      expect(toInput).toHaveAttribute('aria-invalid', 'true')
      expect(toInput).toHaveAttribute('aria-describedby', 'date-range-error')
    })
  })

  describe('AC6: Usability of Document Table on Smaller Viewports', () => {
    it('la tabla de documentos expone un contenedor deslizable con tabIndex=0, role=region y caption semántico', () => {
      const mockDocs = [
        { id: 1, title: 'Doc 1', created: '2026-01-01', document_type: 1, correspondent: 1 },
      ]

      render(
        <MemoryRouter>
          <DocumentTable
            documents={mockDocs as unknown as Parameters<typeof DocumentTable>[0]['documents']}
            types={[{ id: 1, name: 'Factura' }]}
            correspondents={[{ id: 1, name: 'Acme' }]}
          />
        </MemoryRouter>
      )

      const scrollRegion = screen.getByRole('region', { name: /Tabla de documentos/i })
      expect(scrollRegion).toBeInTheDocument()
      expect(scrollRegion).toHaveAttribute('tabindex', '0')

      const table = screen.getByRole('table')
      expect(table).toBeInTheDocument()

      // Headers con scope="col"
      const docHeader = screen.getByRole('columnheader', { name: 'Documento' })
      expect(docHeader).toHaveAttribute('scope', 'col')

      // Enlace de acción accesible
      const actionLink = screen.getByRole('link', { name: 'Ver Doc 1' })
      expect(actionLink).toHaveAttribute('href', '/documentos/1')
    })
  })
})
