import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { UploadProvider } from '../providers/UploadProvider'
import { DocumentsPage } from '../pages/DocumentsPage'
import { DocumentDetailPage } from '../pages/DocumentDetailPage'
import * as documentsService from '../services/documents'
import * as paperlessAccessService from '../services/paperlessAccess'

describe('Document Workflows (AC2)', () => {
  let queryClient: QueryClient

  beforeEach(() => {
    vi.restoreAllMocks()
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: 0 },
        mutations: { retry: false },
      },
    })

    // Mock createObjectURL / revokeObjectURL for preview iframe
    globalThis.URL.createObjectURL = vi.fn().mockReturnValue('blob:http://localhost/mock-preview')
    globalThis.URL.revokeObjectURL = vi.fn()

    // Mock clipboard
    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    })

    // Default permissions mock
    vi.spyOn(paperlessAccessService, 'getPaperlessAccess').mockResolvedValue({
      user: {
        id: 1,
        is_superuser: true,
      },
      permissions: ['delete_document', 'change_document'],
    })

    // Default named items
    vi.spyOn(documentsService, 'listNamedItems').mockResolvedValue([
      { id: 1, name: 'Factura' },
      { id: 2, name: 'Contrato' },
    ])
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  function renderWithProviders(ui: React.ReactElement, initialEntry = '/') {
    return render(
      <QueryClientProvider client={queryClient}>
        <UploadProvider>
          <MemoryRouter initialEntries={[initialEntry]}>
            {ui}
          </MemoryRouter>
        </UploadProvider>
      </QueryClientProvider>
    )
  }

  describe('DocumentsPage (Listado de documentos)', () => {
    const mockDocuments = [
      { id: 1, title: 'Factura Electricidad Enero', created: '2026-01-15', document_type: 1, correspondent: 1, tags: [1] },
      { id: 2, title: 'Contrato Alquiler 2026', created: '2026-02-01', document_type: 2, correspondent: 2, tags: [2] },
    ] as unknown as Awaited<ReturnType<typeof documentsService.listDocuments>>['results']

    it('renderiza la biblioteca de documentos con kicker, título y contador', async () => {
      vi.spyOn(documentsService, 'listDocuments').mockResolvedValue({
        count: 2,
        next: null,
        previous: null,
        results: mockDocuments,
      })

      renderWithProviders(<DocumentsPage mode="library" />, '/documentos')

      expect(screen.getByText('BIBLIOTECA')).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Mis documentos' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Subir documento/i })).toBeInTheDocument()

      await waitFor(() => {
        expect(screen.getByText('2 documentos')).toBeInTheDocument()
        expect(screen.getByText('Factura Electricidad Enero')).toBeInTheDocument()
        expect(screen.getByText('Contrato Alquiler 2026')).toBeInTheDocument()
      })
    })

    it('renderiza la vista en modo bandeja (inbox) consumiendo listInboxDocuments', async () => {
      const listInboxSpy = vi.spyOn(documentsService, 'listInboxDocuments').mockResolvedValue({
        count: 1,
        next: null,
        previous: null,
        results: [mockDocuments[0]],
      })

      renderWithProviders(<DocumentsPage mode="inbox" />, '/bandeja')

      expect(screen.getByText('PAPERLESS · BANDEJA')).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Bandeja de entrada' })).toBeInTheDocument()
      expect(screen.getByText(/Pendientes de organizar/i)).toBeInTheDocument()

      await waitFor(() => {
        expect(listInboxSpy).toHaveBeenCalledTimes(1)
        expect(screen.getByText('Factura Electricidad Enero')).toBeInTheDocument()
      })
    })

    it('muestra estado de carga mientras obtiene los datos', () => {
      vi.spyOn(documentsService, 'listDocuments').mockReturnValue(new Promise(() => {}))

      renderWithProviders(<DocumentsPage mode="library" />)
      expect(screen.getByText('Cargando biblioteca...')).toBeInTheDocument()
    })

    it('muestra estado de error y permite reintentar ante fallo de la API', async () => {
      const listSpy = vi.spyOn(documentsService, 'listDocuments')
        .mockRejectedValueOnce(new Error('Network error'))
        .mockResolvedValueOnce({ count: 1, next: null, previous: null, results: [mockDocuments[0]] })

      renderWithProviders(<DocumentsPage mode="library" />)

      await waitFor(() => {
        expect(screen.getByText('No se pudieron cargar tus documentos.')).toBeInTheDocument()
      })

      const retryBtn = screen.getByRole('button', { name: 'Reintentar' })
      fireEvent.click(retryBtn)

      await waitFor(() => {
        expect(listSpy).toHaveBeenCalledTimes(2)
      })
    })

    it('muestra controles de paginación cuando hay más de 10 documentos', async () => {
      vi.spyOn(documentsService, 'listDocuments').mockResolvedValue({
        count: 25,
        next: '/api/documents/?page=2',
        previous: null,
        results: mockDocuments,
      })

      renderWithProviders(<DocumentsPage mode="library" />)

      await waitFor(() => {
        expect(screen.getByText('Página 1 de 3')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Anterior' })).toBeDisabled()
        expect(screen.getByRole('button', { name: 'Siguiente' })).not.toBeDisabled()
      })

      fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }))

      await waitFor(() => {
        expect(screen.getByText('Página 2 de 3')).toBeInTheDocument()
      })
    })

    it('abre el modal de subida al presionar Subir documento', async () => {
      vi.spyOn(documentsService, 'listDocuments').mockResolvedValue({
        count: 0,
        next: null,
        previous: null,
        results: [],
      })

      renderWithProviders(<DocumentsPage mode="library" />)

      fireEvent.click(screen.getByRole('button', { name: /Subir documento/i }))

      await waitFor(() => {
        expect(screen.getByRole('dialog')).toBeInTheDocument()
        expect(screen.getByText(/Arrastra aquí o selecciona archivos/i)).toBeInTheDocument()
      })
    })
  })

  describe('DocumentDetailPage (Detalle de documento)', () => {
    const mockDetailDoc = {
      id: 42,
      title: 'Contrato de Servicios Cloud',
      content: 'El presente contrato establece los términos y condiciones de soporte 24/7.',
      created: '2026-03-10',
      document_type: 2,
      correspondent: 1,
      tags: [1, 2],
      user_can_change: true,
      user_can_delete: true,
    } as unknown as Awaited<ReturnType<typeof documentsService.getDocument>>

    it('muestra mensaje de error si el ID del documento en la URL es inválido', () => {
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/documentos/invalido']}>
            <Routes>
              <Route path="/documentos/:id" element={<DocumentDetailPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      )

      expect(screen.getByText('Identificador de documento inválido.')).toBeInTheDocument()
    })

    it('muestra estado de carga mientras obtiene el detalle', () => {
      vi.spyOn(documentsService, 'getDocument').mockReturnValue(new Promise(() => {}))

      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/documentos/42']}>
            <Routes>
              <Route path="/documentos/:id" element={<DocumentDetailPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      )

      expect(screen.getByText('Cargando detalles...')).toBeInTheDocument()
    })

    it('renderiza título, metadatos, visor de pestañas y texto reconocido', async () => {
      vi.spyOn(documentsService, 'getDocument').mockResolvedValue(mockDetailDoc)
      vi.spyOn(documentsService, 'getPreview').mockResolvedValue(
        new Blob(['%PDF-1.4 mock data'], { type: 'application/pdf' })
      )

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
        expect(screen.getByDisplayValue('Contrato de Servicios Cloud')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: /Guardar cambios/i })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: /Eliminar/i })).toBeInTheDocument()
      })

      // Cambiar a la pestaña de texto reconocido
      const textTab = screen.getByRole('tab', { name: /Texto reconocido/i })
      fireEvent.click(textTab)

      expect(screen.getByText(/El presente contrato establece los términos y condiciones de soporte 24\/7/i)).toBeInTheDocument()

      // Copiar texto reconocido
      const copyBtn = screen.getByRole('button', { name: /Copiar texto/i })
      fireEvent.click(copyBtn)
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(mockDetailDoc.content)
    })

    it('permite actualizar el título y enviar el formulario de guardado', async () => {
      vi.spyOn(documentsService, 'getDocument').mockResolvedValue(mockDetailDoc)
      vi.spyOn(documentsService, 'getPreview').mockResolvedValue(new Blob([], { type: 'application/pdf' }))
      const updateSpy = vi.spyOn(documentsService, 'updateDocument').mockResolvedValue({
        ...mockDetailDoc,
        title: 'Contrato Actualizado 2026',
      })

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
        expect(screen.getByDisplayValue('Contrato de Servicios Cloud')).toBeInTheDocument()
      })

      const titleInput = screen.getByLabelText(/Título/i)
      fireEvent.change(titleInput, { target: { value: 'Contrato Actualizado 2026' } })

      const saveBtn = screen.getByRole('button', { name: /Guardar cambios/i })
      fireEvent.click(saveBtn)

      await waitFor(() => {
        expect(updateSpy).toHaveBeenCalledWith(42, expect.objectContaining({
          title: 'Contrato Actualizado 2026',
        }))
      })
    })

    it('abre el diálogo de confirmación y procesa la eliminación del documento', async () => {
      vi.spyOn(documentsService, 'getDocument').mockResolvedValue(mockDetailDoc)
      vi.spyOn(documentsService, 'getPreview').mockResolvedValue(new Blob([], { type: 'application/pdf' }))
      const deleteSpy = vi.spyOn(documentsService, 'deleteDocument').mockResolvedValue(undefined)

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
        expect(screen.getByRole('button', { name: /Eliminar/i })).toBeInTheDocument()
      })

      // Abrir modal de confirmación
      fireEvent.click(screen.getByRole('button', { name: /Eliminar/i }))

      expect(screen.getByRole('dialog')).toBeInTheDocument()
      expect(screen.getByText(/¿Eliminar definitivamente/i)).toBeInTheDocument()

      // Confirmar eliminación
      const confirmBtn = screen.getByRole('button', { name: 'Sí, eliminar' })
      fireEvent.click(confirmBtn)

      await waitFor(() => {
        expect(deleteSpy).toHaveBeenCalledWith(42)
      })
    })
  })
})
