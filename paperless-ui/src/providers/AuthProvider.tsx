import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { config } from '../lib/config'
import { displayName, getUserProfile, hasMonitoringRole, hasOcrRole, initAuth, isAuthenticated, isConfigured, login, register, logout, subscribeAuth } from '../services/auth'
import { provisionPaperlessAccount } from '../services/onboarding'

type AuthContextType = {
  loading: boolean
  authenticated: boolean
  configured: boolean
  error: string | null
  name: string
  canOcrExtract: boolean
  canOcrRead: boolean
  canMonitor: boolean
  login: (returnUrl?: string) => Promise<void>
  register: (returnUrl?: string) => Promise<void>
  logout: () => Promise<void>
  refreshAuth: () => Promise<boolean>
}
const AuthContext = createContext<AuthContextType | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true)
  const [authenticated, setAuthenticated] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [authVersion, setAuthVersion] = useState(0)
  const provisionedUser = useRef<string | null>(null)
  const provisioning = useRef<Promise<void> | null>(null)

  const ensurePaperlessAccount = useCallback(async () => {
    if (config.demoMode || !config.authEnabled || !isAuthenticated()) return
    const username = getUserProfile().username ?? ''
    if (provisionedUser.current === username) return
    if (!provisioning.current) {
      provisioning.current = provisionPaperlessAccount().finally(() => {
        provisioning.current = null
      })
    }
    await provisioning.current
    provisionedUser.current = username
  }, [])

  const refreshAuth = useCallback(async (): Promise<boolean> => {
    try {
      const ok = await initAuth()
      const authed = ok && isAuthenticated()
      if (authed) {
        await ensurePaperlessAccount()
        setError(null)
      } else {
        provisionedUser.current = null
      }
      setAuthenticated(authed)
      setAuthVersion(v => v + 1)
      return authed
    } catch (cause) {
      setAuthenticated(false)
      setError(cause instanceof Error
        ? `No pudimos preparar tu cuenta de Paperless: ${cause.message}`
        : 'No pudimos preparar tu cuenta de Paperless. Inténtalo de nuevo.')
      return false
    }
  }, [ensurePaperlessAccount])

  useEffect(() => {
    let mounted = true
    const unsubscribe = subscribeAuth(() => {
      if (!mounted) return
      const authed = isAuthenticated()
      if (!authed) {
        provisionedUser.current = null
      }
      setAuthenticated(authed)
      setAuthVersion(value => value + 1)
    })
    void refreshAuth()
      .finally(() => { if (mounted) setLoading(false) })
    return () => { mounted = false; unsubscribe() }
  }, [refreshAuth])
  // authVersion triggers role/name refresh after a silent token renewal.
  void authVersion
  const value: AuthContextType = {
    loading, authenticated, error,
    configured: isConfigured(),
    name: config.demoMode ? 'Demo' : displayName(),
    canOcrExtract: hasOcrRole('ocr:extract'),
    canOcrRead: hasOcrRole('ocr:job-read'),
    canMonitor: hasMonitoringRole(),
    login, register, logout, refreshAuth,
  }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth necesita AuthProvider')
  return value
}
