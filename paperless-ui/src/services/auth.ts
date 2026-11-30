import Keycloak from 'keycloak-js'
import { config } from '../lib/config'

const client = new Keycloak(config.keycloak)
let initialization: Promise<boolean> | null = null
const listeners = new Set<() => void>()
const notify = () => listeners.forEach(listener => listener())

let demoSession = typeof window !== 'undefined' && sessionStorage.getItem('demo_session') === 'true'

client.onAuthSuccess = () => {
  if (client.token && typeof window !== 'undefined') sessionStorage.setItem('kc_token', client.token)
  if (client.refreshToken && typeof window !== 'undefined') sessionStorage.setItem('kc_refreshToken', client.refreshToken)
  notify()
}
client.onAuthLogout = () => {
  if (typeof window !== 'undefined') {
    sessionStorage.removeItem('kc_token')
    sessionStorage.removeItem('kc_refreshToken')
  }
  notify()
}
client.onAuthRefreshSuccess = () => {
  if (client.token && typeof window !== 'undefined') sessionStorage.setItem('kc_token', client.token)
  if (client.refreshToken && typeof window !== 'undefined') sessionStorage.setItem('kc_refreshToken', client.refreshToken)
  notify()
}
client.onAuthRefreshError = () => {
  if (typeof window !== 'undefined') {
    sessionStorage.removeItem('kc_token')
    sessionStorage.removeItem('kc_refreshToken')
  }
  client.clearToken()
  notify()
}
client.onTokenExpired = () => {
  void client.updateToken(30).then(notify).catch(() => {
    if (typeof window !== 'undefined') {
      sessionStorage.removeItem('kc_token')
      sessionStorage.removeItem('kc_refreshToken')
    }
    client.clearToken()
    notify()
  })
}

export function subscribeAuth(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export async function initAuth(): Promise<boolean> {
  if (config.demoMode || !config.authEnabled) return true
  initialization ??= client.init({
    token: typeof window !== 'undefined' ? (sessionStorage.getItem('kc_token') || undefined) : undefined,
    refreshToken: typeof window !== 'undefined' ? (sessionStorage.getItem('kc_refreshToken') || undefined) : undefined,
    pkceMethod: 'S256',
    responseMode: 'query',
    checkLoginIframe: false,
    silentCheckSsoFallback: false,
  }).then(authenticated => {
    if (client.token && typeof window !== 'undefined') sessionStorage.setItem('kc_token', client.token)
    if (client.refreshToken && typeof window !== 'undefined') sessionStorage.setItem('kc_refreshToken', client.refreshToken)
    return authenticated
  }).catch(() => {
    if (typeof window !== 'undefined') {
      sessionStorage.removeItem('kc_token')
      sessionStorage.removeItem('kc_refreshToken')
    }
    initialization = null
    return false
  })
  return initialization
}

export function isAuthenticated(): boolean {
  if (config.demoMode || !config.authEnabled) return demoSession
  return client.authenticated === true
}

export async function accessToken(): Promise<string | undefined> {
  if (config.demoMode || !config.authEnabled) return undefined
  if (!client.authenticated) throw new Error('La sesión no está iniciada.')
  try {
    await client.updateToken(30)
  } catch {
    client.clearToken()
    if (typeof window !== 'undefined') {
      sessionStorage.removeItem('kc_token')
      sessionStorage.removeItem('kc_refreshToken')
    }
    notify()
    throw new Error('La sesión expiró. Vuelve a iniciar sesión.')
  }
  if (!client.token) throw new Error('La sesión expiró. Vuelve a iniciar sesión.')
  return client.token
}

export function isConfigured(): boolean {
  if (config.demoMode) return true
  if (!config.authEnabled) return false
  return Boolean(
    config.keycloak.url &&
    config.keycloak.realm &&
    config.keycloak.clientId
  )
}

export function getRedirectUri(): string {
  return window.location.origin + '/'
}

export async function login(returnUrl?: string) {
  if (returnUrl && typeof window !== 'undefined') {
    sessionStorage.setItem('auth_return_url', returnUrl)
  }
  if (config.demoMode || !config.authEnabled) {
    demoSession = true
    if (typeof window !== 'undefined') sessionStorage.setItem('demo_session', 'true')
    notify()
    return
  }
  await initAuth()
  await client.login({
    redirectUri: getRedirectUri(),
    scope: 'openid profile email',
  })
}

export async function register(returnUrl?: string) {
  if (returnUrl && typeof window !== 'undefined') {
    sessionStorage.setItem('auth_return_url', returnUrl)
  }
  if (config.demoMode || !config.authEnabled) {
    demoSession = true
    if (typeof window !== 'undefined') sessionStorage.setItem('demo_session', 'true')
    notify()
    return
  }
  await initAuth()
  await client.register({
    redirectUri: getRedirectUri(),
    scope: 'openid profile email',
  })
}

export async function logout() {
  if (config.demoMode || !config.authEnabled) {
    demoSession = false
    if (typeof window !== 'undefined') sessionStorage.removeItem('demo_session')
    notify()
    return
  }
  if (typeof window !== 'undefined') {
    sessionStorage.removeItem('kc_token')
    sessionStorage.removeItem('kc_refreshToken')
    sessionStorage.removeItem('auth_return_url')
  }
  await initAuth()
  await client.logout({ redirectUri: getRedirectUri() })
}

export type UserProfile = {
  fullName: string
  firstName?: string
  lastName?: string
  username?: string
  email?: string
  emailVerified?: boolean
}

export function getUserProfile(): UserProfile {
  if (config.demoMode || !config.authEnabled) return { fullName: 'Usuario Demo', username: 'demo' }
  const claims = client.tokenParsed as Record<string, unknown> | undefined
  const claim = (key: string) => typeof claims?.[key] === 'string' ? (claims[key] as string).trim() : ''
  const firstName = claim('given_name') || undefined
  const lastName = claim('family_name') || undefined
  const fullName = claim('name') || [firstName, lastName].filter(Boolean).join(' ') || claim('preferred_username') || 'Usuario'
  const username = claim('preferred_username') || undefined
  const email = claim('email') || undefined
  const emailVerified = typeof claims?.email_verified === 'boolean' ? claims.email_verified : undefined
  return { fullName, firstName, lastName, username, email, emailVerified }
}

export function displayName() {
  return getUserProfile().fullName
}

export function hasOcrRole(role: string) {
  if (config.demoMode || !config.authEnabled) return true
  const access = client.tokenParsed?.resource_access as Record<string, { roles?: string[] }> | undefined
  return access?.['ocr-api']?.roles?.includes(role) === true
}

export function hasMonitoringRole() {
  if (config.demoMode || !config.authEnabled) return true
  const access = client.tokenParsed?.resource_access as Record<string, { roles?: string[] }> | undefined
  return access?.['monitoring-api']?.roles?.includes('monitoring:read') === true
}
