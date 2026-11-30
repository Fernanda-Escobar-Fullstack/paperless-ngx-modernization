import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { DocumentTable } from '../features/documents/DocumentTable'

const documents = [{ id: 8, title: 'Factura octubre', created: '2026-10-01', document_type: 3, correspondent: 1 }]

describe('Tabla de documentos', () => {
  it('muestra metadatos y permite abrir el documento', () => {
    render(<MemoryRouter><DocumentTable documents={documents} types={[{ id: 3, name: 'Factura' }]} correspondents={[{ id: 1, name: 'Acme' }]}/></MemoryRouter>)
    expect(screen.getByText('Factura octubre')).toBeInTheDocument()
    expect(screen.getByText('Factura')).toBeInTheDocument()
    expect(screen.getByText('Acme')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ver Factura octubre' })).toHaveAttribute('href', '/documentos/8')
  })
})
