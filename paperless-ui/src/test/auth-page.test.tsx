import { cleanup, render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AuthPage } from '../pages/AuthPage'
import * as AuthContextModule from '../providers/AuthProvider'

describe('AuthPage UI & Experience', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  const mockAuth = {
    loading: false,
    authenticated: false,
    configured: true,
    error: null,
    name: 'Usuario',
    canOcrExtract: false,
    canOcrRead: false,
    canMonitor: false,
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
    refreshAuth: vi.fn().mockResolvedValue(false),
  }

  it('renderiza la marca Paperless y el panel narrativo con la pila de documentos 3D', () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue(mockAuth)
    render(
      <MemoryRouter initialEntries={['/']}>
        <AuthPage mode="login" />
      </MemoryRouter>
    )

    expect(screen.getByLabelText(/Paperless, inicio/i)).toBeInTheDocument()
    expect(screen.getByText(/TU ESPACIO, EN ORDEN/i)).toBeInTheDocument()
    expect(screen.getByText(/Todo lo importante,/i)).toBeInTheDocument()
    expect(screen.getByText(/en un solo lugar/i)).toBeInTheDocument()
    expect(screen.getByText('PDF')).toBeInTheDocument()
    expect(screen.getByText('Hace un momento')).toBeInTheDocument()
  })

  it('permite alternar entre inicio de sesión y registro interactivamente sin redirección forzada', () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue(mockAuth)
    render(
      <MemoryRouter initialEntries={['/']}>
        <AuthPage mode="login" />
      </MemoryRouter>
    )

    // Initially on Login mode
    expect(screen.getByText('BIENVENIDO A PAPERLESS')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Iniciar sesión' })).toHaveClass('active')
    expect(screen.getByRole('button', { name: /Iniciar sesión/i })).toBeInTheDocument()

    // Click on Register tab
    fireEvent.click(screen.getByRole('tab', { name: 'Registrarme' }))

    expect(screen.getByText('EMPIEZA CON BUEN PIE')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Registrarme' })).toHaveClass('active')
    expect(screen.getByRole('button', { name: /Crear mi cuenta/i })).toBeInTheDocument()
  })

  it('muestra el estado de callback preparando el acceso seguro', () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      ...mockAuth,
      refreshAuth: vi.fn().mockReturnValue(new Promise(() => {})), // in progress
    })
    render(
      <MemoryRouter initialEntries={['/auth/callback']}>
        <AuthPage mode="callback" />
      </MemoryRouter>
    )

    expect(screen.getByText('UN MOMENTO')).toBeInTheDocument()
    expect(screen.getByText('Estamos preparando tu acceso.')).toBeInTheDocument()
  })
})
