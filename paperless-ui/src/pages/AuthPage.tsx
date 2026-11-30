import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../providers/AuthProvider'

export type AuthMode = 'login' | 'register' | 'callback'

interface AuthPageProps {
  mode?: AuthMode
}

export function AuthPage({ mode: propMode }: AuthPageProps) {
  const location = useLocation()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { authenticated, configured, error: authError, login, register, refreshAuth } = useAuth()

  // Determine initial mode from props or current pathname
  const initialMode: AuthMode = propMode ?? (
    location.pathname.includes('/register') ? 'register' :
    location.pathname.includes('/auth/callback') ? 'callback' : 'login'
  )

  const [activeTab, setActiveTab] = useState<'login' | 'register'>(
    initialMode === 'register' ? 'register' : 'login'
  )

  // In callback mode, stay callback; otherwise use activeTab chosen by the user
  const mode: AuthMode = initialMode === 'callback' ? 'callback' : activeTab

  const returnUrl = searchParams.get('returnUrl') || '/'
  const [busy, setBusy] = useState(mode === 'callback')
  const [callbackReady, setCallbackReady] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

  // Handle callback mode initialization
  useEffect(() => {
    let active = true
    if (mode === 'callback') {
      setBusy(true)
      setErrorMessage('')
      refreshAuth()
        .then(isAuthed => {
          if (!active) return
          if (isAuthed) {
            setCallbackReady(true)
            const timer = setTimeout(() => {
              navigate(returnUrl, { replace: true })
            }, 900)
            return () => clearTimeout(timer)
          } else {
            setErrorMessage('No se pudo completar el inicio de sesión. Inténtalo de nuevo.')
          }
        })
        .catch(() => {
          if (active) {
            setErrorMessage('No se pudo preparar tu cuenta de Paperless. Inténtalo de nuevo en unos momentos.')
          }
        })
        .finally(() => {
          if (active) setBusy(false)
        })
    }
    return () => {
      active = false
    }
  }, [mode, refreshAuth, navigate, returnUrl])

  // Redirect away from login / register only if ALREADY authenticated
  useEffect(() => {
    if (authenticated && (mode === 'login' || mode === 'register') && returnUrl !== '/') {
      navigate(returnUrl, { replace: true })
    }
  }, [authenticated, mode, navigate, returnUrl])

  async function continueWithAuthentication() {
    setBusy(true)
    setErrorMessage('')
    try {
      if (mode === 'register') {
        await register(returnUrl)
      } else {
        await login(returnUrl)
      }
    } catch {
      setErrorMessage('No fue posible continuar. Comprueba tu conexión e inténtalo de nuevo.')
      setBusy(false)
    }
  }

  const effectiveError = errorMessage || authError

  return (
    <main className="auth-shell">
      {/* Story & Branding Left Panel */}
      <section className="story-panel" aria-label="Paperless">
        <Link to="/" className="brand" aria-label="Paperless, inicio">
          <span className="brand-mark" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          <span>
            paperless<span className="brand-dot">.</span>
          </span>
        </Link>

        <div className="story-copy">
          <span className="eyebrow">
            <span className="status-dot" /> TU ESPACIO, EN ORDEN
          </span>
          <h1>
            Todo lo importante,
            <br />
            <em>en un solo lugar.</em>
          </h1>
          <p>Una forma más tranquila de organizar tus documentos y encontrar lo que necesitas.</p>

          <div className="paper-stack" aria-hidden="true">
            <div className="paper paper-back">
              <i />
              <i />
              <i />
            </div>
            <div className="paper paper-middle">
              <b>PDF</b>
              <i />
              <i />
              <i />
            </div>
            <div className="paper paper-front">
              <span className="paper-icon">✳</span>
              <strong>
                Documento
                <br />
                encontrado
              </strong>
              <small>Hace un momento</small>
              <span className="paper-check">✓</span>
            </div>
            <span className="sparkle sparkle-one">✳</span>
            <span className="sparkle sparkle-two">✦</span>
          </div>
        </div>

        <div className="story-footer">
          <span>Organizado para darte espacio.</span>
          <span>© Paperless-ngx</span>
        </div>
      </section>

      {/* Interactive Form Right Panel */}
      <section className="form-panel">
        <div className="form-topline">
          <span>GESTIÓN DOCUMENTAL, MÁS SIMPLE</span>
          <span className="secure-label">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 7V5a4 4 0 0 1 8 0v2M3 7h10v7H3z" />
            </svg>
            Acceso seguro
          </span>
        </div>

        <div className="auth-card">
          {mode === 'callback' ? (
            <>
              <div className={`welcome-icon ${callbackReady ? 'success-icon' : ''}`}>
                <span>{callbackReady ? '✓' : '↗'}</span>
              </div>
              <p className="kicker">
                {callbackReady ? 'ACCESO COMPLETADO' : 'UN MOMENTO'}
              </p>
              <h2>
                {callbackReady ? '¡Bienvenido a Paperless!' : 'Estamos preparando tu acceso.'}
              </h2>
              <p className="intro">
                {callbackReady
                  ? 'Tu sesión está lista. Ya puedes continuar.'
                  : 'Estamos verificando tus datos de acceso de forma segura.'}
              </p>

              {busy && (
                <div className="loading-line">
                  <span />
                </div>
              )}

              {callbackReady && (
                <Link to={returnUrl} className="primary-button link-button">
                  Continuar a Paperless <span>→</span>
                </Link>
              )}

              {effectiveError && (
                <>
                  <p className="error-note" role="alert">
                    {effectiveError}
                  </p>
                  <button
                    type="button"
                    className="primary-button"
                    style={{ marginTop: 20 }}
                    onClick={() => setActiveTab('login')}
                  >
                    Volver a Iniciar sesión <span>→</span>
                  </button>
                </>
              )}
            </>
          ) : (
            <>
              <p className="kicker">
                {mode === 'register' ? 'EMPIEZA CON BUEN PIE' : 'BIENVENIDO A PAPERLESS'}
              </p>
              <h2>{mode === 'register' ? 'Crea tu espacio.' : 'Qué bueno verte.'}</h2>
              <p className="intro">
                {mode === 'register'
                  ? 'Crea tu cuenta para organizar tus documentos.'
                  : 'Inicia sesión para volver a tus documentos.'}
              </p>

              <div className="mode-switch" role="tablist" aria-label="Acceso o registro">
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'login'}
                  className={mode === 'login' ? 'active' : ''}
                  onClick={() => setActiveTab('login')}
                >
                  Iniciar sesión
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'register'}
                  className={mode === 'register' ? 'active' : ''}
                  onClick={() => setActiveTab('register')}
                >
                  Registrarme
                </button>
              </div>

              <div className="identity-note">
                <span className="identity-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24">
                    <path d="M12 3 19 6v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6l7-3Z" />
                    <path d="m9 12 2 2 4-4" />
                  </svg>
                </span>
                <span>
                  <strong>Tu cuenta, protegida</strong>
                  <small>Tu contraseña se administra de forma segura.</small>
                </span>
              </div>

              <button
                className="primary-button"
                type="button"
                onClick={() => void continueWithAuthentication()}
                disabled={busy || !configured}
              >
                {busy ? (
                  <>
                    <span className="spinner" /> Conectando…
                  </>
                ) : (
                  <>
                    {mode === 'register' ? 'Crear mi cuenta' : 'Iniciar sesión'} <span>→</span>
                  </>
                )}
              </button>

              {!configured && (
                <p className="config-note">
                  El acceso todavía no está disponible. Inténtalo más tarde.
                </p>
              )}

              {effectiveError && (
                <p className="error-note" role="alert">
                  {effectiveError}
                </p>
              )}

              <div className="divider">
                <span />
                <small>ACCESO SEGURO</small>
                <span />
              </div>

              <p className="provider-copy">
                {mode === 'register'
                  ? 'Completarás el registro en una página segura.'
                  : 'Te llevaremos a una página segura para verificar tu cuenta.'}
              </p>
            </>
          )}
        </div>

        <footer className="form-footer">
          <span>Protegemos tu acceso y cuidamos tus documentos.</span>
          <span className="footer-lock">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 7V5a4 4 0 0 1 8 0v2M3 7h10v7H3z" />
            </svg>
            Tus datos están protegidos
          </span>
        </footer>
      </section>
    </main>
  )
}
