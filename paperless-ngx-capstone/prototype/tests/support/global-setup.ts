import type { FullConfig } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

export default async function globalSetup(config: FullConfig): Promise<void> {
  const baseURL = String(config.projects[0]?.use.baseURL ?? process.env.E2E_BASE_URL ?? 'http://localhost:5173')
  const url = new URL(baseURL)
  const localHosts = ['localhost', '127.0.0.1', '[::1]', '::1']
  if (!localHosts.includes(url.hostname)) {
    throw new Error('E2E_BASE_URL must use localhost to prevent sending synthetic documents to a remote environment.')
  }
  for (const value of [process.env.E2E_KEYCLOAK_URL ?? 'http://localhost:8080', process.env.E2E_GATEWAY_URL ?? 'http://localhost:8085']) {
    if (!localHosts.includes(new URL(value).hostname)) throw new Error('E2E Keycloak and Gateway URLs must use localhost.')
  }

  const missing = ['E2E_KEYCLOAK_USERNAME', 'E2E_KEYCLOAK_PASSWORD']
    .filter(name => !process.env[name])
  if (missing.length) {
    throw new Error(`Set ${missing.join(' and ')} in the current shell before running the authenticated E2E flow. Values are never printed or stored.`)
  }

  const resultsDir = resolve('results')
  await mkdir(resultsDir, { recursive: true })
  await writeFile(resolve(resultsDir, 'observability.jsonl'), '', 'utf8')

  const readinessTargets = [
    new URL('/', baseURL).toString(),
    new URL('/realms/paperless/.well-known/openid-configuration', process.env.E2E_KEYCLOAK_URL ?? 'http://localhost:8080').toString(),
    new URL('/healthz', process.env.E2E_GATEWAY_URL ?? 'http://localhost:8085').toString(),
    new URL('/api/documents/', process.env.E2E_GATEWAY_URL ?? 'http://localhost:8085').toString(),
  ]
  for (const target of readinessTargets) {
    let ready = false
    let lastError: unknown
    for (let attempt = 0; attempt < 30; attempt++) {
      try {
        const response = await fetch(target, { signal: AbortSignal.timeout(5_000) })
        const paperlessProbe = new URL(target).pathname === '/api/documents/'
        if (response.ok || (paperlessProbe && response.status === 401)) { ready = true; break }
        lastError = new Error(`HTTP ${response.status}`)
      } catch (error) { lastError = error }
      await new Promise(resolveDelay => setTimeout(resolveDelay, 2_000))
    }
    if (!ready) throw new Error(`E2E dependency did not become ready: ${new URL(target).origin}${new URL(target).pathname} (${lastError instanceof Error ? lastError.name : 'unavailable'}).`)
  }
}
