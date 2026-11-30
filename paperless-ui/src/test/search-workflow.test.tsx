import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SearchPage } from '../pages/SearchPage'
import * as searchService from '../services/search'
import * as documentsService from '../services/documents'

describe('Search & Filter Workflow (AC3)', () => {
  let queryClient: QueryClient

  beforeEach(() => {
    vi.restoreAllMocks()
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: 0 },
      },
    })

    // Mock catalog dropdowns
    vi.spyOn(documentsService, 'listNamedItems').mockImplementation((resource) => {
      if (resource === 'document_types') {
        return Promise.resolve([
          { id: 1, name: 'Factura' },
          { id: 2, name: 'Contrato' },
        ])
      }
      if (resource === 'correspondents') {
        return Promise.resolve([
          { id: 10, name: 'Proveedor Cloud S.A.' },
          { id: 20, name: 'Banco Central' },
        ])
      }
      if (resource === 'tags') {
        return Promise.resolve([
          { id: 100, name: 'Urgente' },
          { id: 200, name: 'Pendiente' },
        ])
      }
      return Promise.resolve([])
    })
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  function renderSearchPage(initialUrl = '/buscar') {
    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[initialUrl]}>
          <Routes>
            <Route path="/buscar" element={<SearchPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
  }

  it('renderiza la interfaz inicial de búsqueda con el input y filtros', async () => {
    renderSearchPage()

    expect(screen.getByRole('heading', { name: 'Encuentra lo que necesitas' })).toBeInTheDocument()
    expect(screen.getByLabelText('Término de búsqueda')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Buscar/i })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /Filtros/i })).toBeInTheDocument()

    // Valida carga de opciones en los selects
    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'Factura' })).toBeInTheDocument()
      expect(screen.getByRole('option', { name: 'Proveedor Cloud S.A.' })).toBeInTheDocument()
      expect(screen.getByText('Urgente')).toBeInTheDocument()
    })
  })

  it('ejecuta búsqueda y muestra resultados coincidentes con títulos, fragmentos y enlaces', async () => {
    const mockSearchResults = {
      items: [
        {
          documentId: 101,
          title: 'Factura Hosting Enero 2026',
          snippet: 'Servicio de servidores dedicados y almacenamiento SSD...',
          score: 0.95,
          createdAt: '2026-01-10',
          documentTypeId: 1,
          correspondentId: 10,
          tagIds: [100],
        },
      ],
      pagination: { page: 1, pageSize: 10, total: 1, totalPages: 1 },
    }

    const searchSpy = vi.spyOn(searchService, 'searchDocuments').mockResolvedValue(mockSearchResults)

    renderSearchPage('/buscar?q=Hosting')

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith(expect.objectContaining({
        query: 'Hosting',
        page: 1,
      }))
      expect(screen.getByText('Factura Hosting Enero 2026')).toBeInTheDocument()
      expect(screen.getByText(/Servicio de servidores dedicados y almacenamiento SSD/i)).toBeInTheDocument()
      expect(screen.getByText(/ID #101/i)).toBeInTheDocument()
      expect(screen.getByRole('link', { name: /Factura Hosting Enero 2026/i })).toHaveAttribute('href', '/documentos/101')
    })
  })

  it('permite enviar una nueva consulta desde el formulario', async () => {
    const searchSpy = vi.spyOn(searchService, 'searchDocuments').mockResolvedValue({
      items: [],
      pagination: { page: 1, pageSize: 10, total: 0, totalPages: 0 },
    })

    renderSearchPage('/buscar')

    const input = screen.getByLabelText('Término de búsqueda')
    fireEvent.change(input, { target: { value: 'Contrato nuevo' } })

    const submitBtn = screen.getByRole('button', { name: /Buscar/i })
    fireEvent.click(submitBtn)

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith(expect.objectContaining({
        query: 'Contrato nuevo',
      }))
    })
  })

  it('aplica filtros por tipo de documento y corresponsal', async () => {
    const searchSpy = vi.spyOn(searchService, 'searchDocuments').mockResolvedValue({
      items: [],
      pagination: { page: 1, pageSize: 10, total: 0, totalPages: 0 },
    })

    renderSearchPage('/buscar?q=Servicios')

    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'Factura' })).toBeInTheDocument()
    })

    // Seleccionar tipo de documento
    const typeSelect = screen.getByLabelText(/Tipo de documento/i)
    fireEvent.change(typeSelect, { target: { value: '1' } })

    // Seleccionar corresponsal
    const correspondentSelect = screen.getByLabelText(/Corresponsal/i)
    fireEvent.change(correspondentSelect, { target: { value: '10' } })

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith(expect.objectContaining({
        query: 'Servicios',
        documentTypeId: 1,
        correspondentId: 10,
      }))
    })
  })

  it('permite alternar etiquetas y limpiar todos los filtros aplicados', async () => {
    const searchSpy = vi.spyOn(searchService, 'searchDocuments').mockResolvedValue({
      items: [],
      pagination: { page: 1, pageSize: 10, total: 0, totalPages: 0 },
    })

    renderSearchPage('/buscar?q=Reporte')

    await waitFor(() => {
      expect(screen.getByText('Urgente')).toBeInTheDocument()
    })

    // Activar etiqueta
    const tagButton = screen.getByText('Urgente')
    fireEvent.click(tagButton)

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith(expect.objectContaining({
        query: 'Reporte',
        tagIds: [100],
      }))
    })

    // Limpiar filtros
    const clearBtn = screen.getByRole('button', { name: /Limpiar/i })
    fireEvent.click(clearBtn)

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith(expect.objectContaining({
        query: 'Reporte',
        tagIds: [],
        documentTypeId: undefined,
        correspondentId: undefined,
      }))
    })
  })

  it('muestra estado vacío (Sin resultados) cuando la búsqueda no devuelve coincidencias', async () => {
    vi.spyOn(searchService, 'searchDocuments').mockResolvedValue({
      items: [],
      pagination: { page: 1, pageSize: 10, total: 0, totalPages: 0 },
    })

    renderSearchPage('/buscar?q=TerminoInexistente')

    await waitFor(() => {
      expect(screen.getByText('Sin resultados')).toBeInTheDocument()
      expect(screen.getByText(/Prueba con otras palabras o elimina filtros/i)).toBeInTheDocument()
    })
  })

  it('muestra advertencia cuando el rango de fechas es inválido (desde > hasta)', async () => {
    renderSearchPage('/buscar?q=Balance')

    const dateFrom = screen.getByLabelText(/Desde/i)
    const dateTo = screen.getByLabelText(/Hasta/i)

    fireEvent.change(dateFrom, { target: { value: '2026-12-31' } })
    fireEvent.change(dateTo, { target: { value: '2026-01-01' } })

    expect(screen.getByText(/La fecha inicial no puede ser posterior a la final/i)).toBeInTheDocument()
  })
})
