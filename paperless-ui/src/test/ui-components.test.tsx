import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRef } from 'react'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'
import { StatusBadge } from '../components/ui/StatusBadge'

describe('Reusable UI Components (AC1)', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  describe('Button component', () => {
    it('renderiza texto y maneja clics', () => {
      const handleClick = vi.fn()
      render(<Button onClick={handleClick}>Guardar cambios</Button>)

      const button = screen.getByRole('button', { name: 'Guardar cambios' })
      expect(button).toBeInTheDocument()
      expect(button).toHaveClass('btn', 'btn-primary', 'btn-md')

      fireEvent.click(button)
      expect(handleClick).toHaveBeenCalledTimes(1)
    })

    it('aplica las clases de variantes y tamaños correspondientes', () => {
      const { rerender } = render(<Button variant="danger" size="sm">Eliminar</Button>)
      expect(screen.getByRole('button')).toHaveClass('btn-danger', 'btn-sm')

      rerender(<Button variant="secondary" size="md">Cancelar</Button>)
      expect(screen.getByRole('button')).toHaveClass('btn-secondary', 'btn-md')

      rerender(<Button variant="ghost">Opciones</Button>)
      expect(screen.getByRole('button')).toHaveClass('btn-ghost')
    })

    it('respeta la propiedad disabled e impide clics', () => {
      const handleClick = vi.fn()
      render(<Button disabled onClick={handleClick}>Deshabilitado</Button>)

      const button = screen.getByRole('button', { name: 'Deshabilitado' })
      expect(button).toBeDisabled()

      fireEvent.click(button)
      expect(handleClick).not.toHaveBeenCalled()
    })

    it('reenvía la referencia ref al elemento button', () => {
      const ref = createRef<HTMLButtonElement>()
      render(<Button ref={ref}>Con Referencia</Button>)
      expect(ref.current).toBeInstanceOf(HTMLButtonElement)
    })
  })

  describe('Card component', () => {
    it('renderiza el contenedor section con clase panel y contenido hijo', () => {
      render(
        <Card className="custom-panel-class" data-testid="test-card">
          <h3>Título de tarjeta</h3>
          <p>Contenido informativo</p>
        </Card>
      )

      const card = screen.getByTestId('test-card')
      expect(card.tagName).toBe('SECTION')
      expect(card).toHaveClass('panel', 'custom-panel-class')
      expect(screen.getByText('Título de tarjeta')).toBeInTheDocument()
      expect(screen.getByText('Contenido informativo')).toBeInTheDocument()
    })
  })

  describe('ConfirmDialog component', () => {
    it('renderiza el mensaje de confirmación con el nombre del documento cuando open=true', () => {
      render(
        <ConfirmDialog
          open={true}
          onOpenChange={vi.fn()}
          name="Contrato_Arrendamiento_2026.pdf"
          working={false}
          onConfirm={vi.fn()}
        />
      )

      expect(screen.getByRole('dialog')).toBeInTheDocument()
      expect(screen.getByText(/¿Eliminar definitivamente/i)).toBeInTheDocument()
      expect(screen.getByText('Contrato_Arrendamiento_2026.pdf')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Cancelar' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Sí, eliminar' })).toBeInTheDocument()
    })

    it('dispara onConfirm al pulsar en el botón de confirmación', () => {
      const handleConfirm = vi.fn()
      render(
        <ConfirmDialog
          open={true}
          onOpenChange={vi.fn()}
          name="Factura.pdf"
          working={false}
          onConfirm={handleConfirm}
        />
      )

      fireEvent.click(screen.getByRole('button', { name: 'Sí, eliminar' }))
      expect(handleConfirm).toHaveBeenCalledTimes(1)
    })

    it('dispara onOpenChange(false) al pulsar Cancelar', () => {
      const handleOpenChange = vi.fn()
      render(
        <ConfirmDialog
          open={true}
          onOpenChange={handleOpenChange}
          name="Factura.pdf"
          working={false}
          onConfirm={vi.fn()}
        />
      )

      fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
      expect(handleOpenChange).toHaveBeenCalledWith(false)
    })

    it('muestra estado de carga y deshabilita botones cuando working=true', () => {
      render(
        <ConfirmDialog
          open={true}
          onOpenChange={vi.fn()}
          name="Factura.pdf"
          working={true}
          onConfirm={vi.fn()}
        />
      )

      expect(screen.getByText('Eliminando documento…')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Cancelar' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Eliminando…' })).toBeDisabled()
    })

    it('muestra mensaje de error cuando se le pasa error', () => {
      render(
        <ConfirmDialog
          open={true}
          onOpenChange={vi.fn()}
          name="Factura.pdf"
          working={false}
          error="No se pudo eliminar el documento debido a un error de red"
          onConfirm={vi.fn()}
        />
      )

      const alert = screen.getByRole('alert')
      expect(alert).toHaveTextContent('No se pudo eliminar el documento debido a un error de red')
    })

    it('muestra mensaje de éxito y aviso de redirección cuando success=true', () => {
      render(
        <ConfirmDialog
          open={true}
          onOpenChange={vi.fn()}
          name="Factura.pdf"
          working={false}
          success={true}
          onConfirm={vi.fn()}
        />
      )

      expect(screen.getByText('El documento se eliminó correctamente')).toBeInTheDocument()
      expect(screen.getByText('Volviendo a tu biblioteca…')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Sí, eliminar' })).not.toBeInTheDocument()
    })
  })

  describe('StatusBadge component', () => {
    it('renderiza correctamente el badge de estado completado', () => {
      render(<StatusBadge status="completed" />)
      const badge = screen.getByText('Completado')
      expect(badge).toBeInTheDocument()
      expect(badge).toHaveClass('status-pill', 'completed')
    })

    it('renderiza correctamente el badge de estado procesando', () => {
      render(<StatusBadge status="processing" />)
      const badge = screen.getByText('Procesando')
      expect(badge).toBeInTheDocument()
      expect(badge).toHaveClass('status-pill', 'processing')
    })

    it('renderiza correctamente el badge de estado error', () => {
      render(<StatusBadge status="error" />)
      const badge = screen.getByText('Error')
      expect(badge).toBeInTheDocument()
      expect(badge).toHaveClass('status-pill', 'error')
    })
  })
})

