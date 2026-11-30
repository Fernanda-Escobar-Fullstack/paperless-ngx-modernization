const clean = (value: string | undefined, fallback: string) =>
  (value?.trim() || fallback).replace(/\/+$/, '')

export const config = {
  demoMode: import.meta.env.VITE_DEMO_MODE === 'true',
  authEnabled: import.meta.env.VITE_AUTH_ENABLED !== 'false',
  // Explicit opt-in only: existing microservices remain the default.
  ocrBackend: import.meta.env.VITE_OCR_BACKEND === 'legacy' ? 'legacy' : 'microservice',
  searchBackend: import.meta.env.VITE_SEARCH_BACKEND === 'legacy' ? 'legacy' : 'microservice',
  features: {
    ocrEnabled: import.meta.env.VITE_FEATURE_OCR_ENABLED !== 'false',
    searchEnabled: import.meta.env.VITE_FEATURE_SEARCH_ENABLED !== 'false',
  },
  paperlessApi: clean(import.meta.env.VITE_PAPERLESS_API_BASE, 'http://localhost:8085/api'),
  searchApi: clean(import.meta.env.VITE_SEARCH_API_BASE, 'http://localhost:8085/v1/search'),
  ocrApi: clean(import.meta.env.VITE_OCR_API_BASE, 'http://localhost:8085/v1/ocr'),
  monitoringApi: clean(import.meta.env.VITE_MONITORING_API_BASE, 'http://localhost:8085/api/observability'),
  grafanaUrl: clean(import.meta.env.VITE_GRAFANA_URL, 'http://localhost:3000'),
  keycloak: {
    url: clean(import.meta.env.VITE_KEYCLOAK_URL, 'http://localhost:8080'),
    realm: import.meta.env.VITE_KEYCLOAK_REALM || 'paperless',
    clientId: import.meta.env.VITE_KEYCLOAK_CLIENT_ID || 'codeforce-paperless-ui',
  },
}
