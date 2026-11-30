import { chromium, type FullConfig } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

export default async function globalSetup(config: FullConfig): Promise<void> {
  const baseUrl = String(config.projects[0]?.use.baseURL ?? 'http://localhost:4200')
  const storageStatePath = resolve(__dirname, 'test-results/auth.json')
  await mkdir(resolve(__dirname, 'test-results'), { recursive: true })

  const browser = await chromium.launch({ headless: false })
  try {
    const context = await browser.newContext()
    const page = await context.newPage()
    await page.goto(new URL('/login', baseUrl).toString())
    await page.getByRole('button', { name: 'Iniciar sesión' }).click()

    console.log('Completa el inicio de sesión en la ventana de Keycloak que se abrió.')
    await page.waitForURL(
      (url) => url.origin === new URL(baseUrl).origin && url.pathname === '/auth/callback',
      { timeout: 180_000 },
    )
    const continueLink = page.getByRole('link', { name: /Continuar a Paperless/ })
    await continueLink.waitFor({ state: 'visible', timeout: 90_000 })
    await continueLink.click()
    await page.waitForURL(
      (url) => url.origin === new URL(baseUrl).origin && url.pathname === '/dashboard',
      { timeout: 60_000 },
    )
    await context.storageState({ path: storageStatePath })
    await context.close()
  } finally {
    await browser.close()
  }
}
