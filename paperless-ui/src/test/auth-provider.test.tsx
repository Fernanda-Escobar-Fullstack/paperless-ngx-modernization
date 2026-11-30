import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider, useAuth } from '../providers/AuthProvider'

const authState = vi.hoisted(() => ({
  authenticated: false,
  listener: undefined as (() => void) | undefined,
}))

vi.mock('../lib/config', () => ({
  config: { demoMode: true, authEnabled: false },
}))

vi.mock('../services/auth', () => ({
  initAuth: vi.fn().mockResolvedValue(true),
  isAuthenticated: () => authState.authenticated,
  isConfigured: () => true,
  subscribeAuth: (listener: () => void) => {
    authState.listener = listener
    return () => { authState.listener = undefined }
  },
  displayName: () => 'Usuario Demo',
  getUserProfile: () => ({ fullName: 'Usuario Demo', username: 'demo' }),
  hasOcrRole: () => true,
  hasMonitoringRole: () => true,
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
}))

function AuthState() {
  const { authenticated } = useAuth()
  return <p>{authenticated ? 'Sesión activa' : 'Sesión cerrada'}</p>
}

describe('AuthProvider', () => {
  beforeEach(() => {
    authState.authenticated = false
    authState.listener = undefined
  })

  afterEach(() => cleanup())

  it('updates authenticated state when the auth service notifies a session change', async () => {
    render(<AuthProvider><AuthState /></AuthProvider>)

    expect(await screen.findByText('Sesión cerrada')).toBeInTheDocument()

    await act(async () => {
      authState.authenticated = true
      authState.listener?.()
    })
    expect(screen.getByText('Sesión activa')).toBeInTheDocument()

    await act(async () => {
      authState.authenticated = false
      authState.listener?.()
    })
    expect(screen.getByText('Sesión cerrada')).toBeInTheDocument()
  })
})
