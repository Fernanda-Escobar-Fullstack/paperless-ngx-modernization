import { expect, type Page } from '@playwright/test'

export async function signIn(page: Page, returnUrl = '/documentos'): Promise<void> {
  await page.goto(`/login?returnUrl=${encodeURIComponent(returnUrl)}`)
  await page.getByRole('button', { name: /^Iniciar sesión/ }).click()
  await page.locator('input[name="username"]').fill(process.env.E2E_KEYCLOAK_USERNAME!)
  await page.locator('input[name="password"]').fill(process.env.E2E_KEYCLOAK_PASSWORD!)
  await page.locator('button[type="submit"], input[type="submit"]').first().click()
  await expect(page.getByRole('link', { name: 'Documentos', exact: true })).toBeVisible({ timeout: 120_000 })
}

export async function readOcrRoleFlags(page: Page): Promise<{ canExtract: boolean; canRead: boolean }> {
  return page.evaluate(() => {
    const token = sessionStorage.getItem('kc_token')
    if (!token) return { canExtract: false, canRead: false }
    try {
      const encoded = token.split('.')[1]?.replaceAll('-', '+').replaceAll('_', '/')
      if (!encoded) return { canExtract: false, canRead: false }
      const payload = JSON.parse(atob(encoded)) as {
        resource_access?: Record<string, { roles?: unknown }>
      }
      const roles = payload.resource_access?.['ocr-api']?.roles
      return {
        canExtract: Array.isArray(roles) && roles.includes('ocr:extract'),
        canRead: Array.isArray(roles) && roles.includes('ocr:job-read'),
      }
    } catch {
      return { canExtract: false, canRead: false }
    }
  })
}
