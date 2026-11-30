import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'

const { sendDocument, readProcessingTask, getDocument } = vi.hoisted(() => ({
  sendDocument: vi.fn(),
  readProcessingTask: vi.fn(),
  getDocument: vi.fn(),
}))
vi.mock('../services/upload', () => ({ sendDocument, readProcessingTask }))
vi.mock('../services/documents', () => ({ getDocument }))
import { LegacyOcrPage } from '../pages/LegacyOcrPage'

afterEach(() => { cleanup(); vi.clearAllMocks() })

function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<MemoryRouter><QueryClientProvider client={queryClient}>
    <LegacyOcrPage/>
  </QueryClientProvider></MemoryRouter>)
}

describe('Feature toggle OCR legacy / Paperless native', () => {
  it('sube a Paperless y usa su task_id, no simula trabajos del OCR microservicio', async () => {
    sendDocument.mockResolvedValue('native-task-42')
    readProcessingTask.mockResolvedValue({
      task_id: 'native-task-42', status: 'SUCCESS', related_document_ids: [42],
    })
    getDocument.mockResolvedValue({ id: 42, title: 'Documento procesado', content: 'Nebulosa OCR' })
    mount()
    expect(screen.getByText(/Modo legacy: el OCR nativo/)).toBeInTheDocument()
    const file = new File(['texto'], 'prueba.pdf', { type: 'application/pdf' })
    fireEvent.change(screen.getByLabelText('Seleccionar archivo'), { target: { files: [file] } })
    fireEvent.click(screen.getByRole('button', { name: /Subir y procesar/ }))
    await waitFor(() => expect(sendDocument).toHaveBeenCalledTimes(1))
    expect(sendDocument.mock.calls[0][0]).toBe(file)
    await waitFor(() => expect(screen.getByText(/Nebulosa OCR/)).toBeInTheDocument())
    expect(readProcessingTask).toHaveBeenCalledWith('native-task-42', expect.anything())
    expect(getDocument).toHaveBeenCalledWith(42)
  })

  it('muestra error de importación sin afirmar que OCR terminó correctamente', async () => {
    sendDocument.mockRejectedValue(new Error('No disponible'))
    mount()
    const file = new File(['x'], 'fallo.pdf', { type: 'application/pdf' })
    fireEvent.change(screen.getByLabelText('Seleccionar archivo'), { target: { files: [file] } })
    fireEvent.click(screen.getByRole('button', { name: /Subir y procesar/ }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('No disponible'))
  })
})
