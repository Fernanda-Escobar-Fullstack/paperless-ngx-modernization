/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_DEMO_MODE?: string
  readonly VITE_AUTH_ENABLED?: string
  readonly VITE_PAPERLESS_API_BASE?: string
  readonly VITE_SEARCH_API_BASE?: string
  readonly VITE_OCR_API_BASE?: string
  readonly VITE_OCR_BACKEND?: string
  readonly VITE_SEARCH_BACKEND?: string
  readonly VITE_FEATURE_OCR_ENABLED?: string
  readonly VITE_FEATURE_SEARCH_ENABLED?: string
  readonly VITE_KEYCLOAK_URL?: string
  readonly VITE_KEYCLOAK_REALM?: string
  readonly VITE_KEYCLOAK_CLIENT_ID?: string
}
interface ImportMeta {
  readonly env: ImportMetaEnv
}
