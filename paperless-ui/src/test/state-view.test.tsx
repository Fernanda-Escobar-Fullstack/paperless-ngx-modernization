import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { EmptyState, ErrorState, LoadingState } from '../components/ui/StateView'

describe('Estados visibles', () => {
  it('informa la carga', () => { render(<LoadingState/>); expect(screen.getByRole('status')).toHaveTextContent('Cargando documentos') })
  it('explica la ausencia de documentos', () => { render(<EmptyState/>); expect(screen.getByText('No hay documentos')).toBeInTheDocument() })
  it('muestra el error y permite reintentar', () => { const retry = vi.fn(); render(<ErrorState message="Servicio no disponible" onRetry={retry}/>); expect(screen.getByRole('alert')).toHaveTextContent('Servicio no disponible'); fireEvent.click(screen.getByRole('button', { name: 'Reintentar' })); expect(retry).toHaveBeenCalledOnce() })
})
