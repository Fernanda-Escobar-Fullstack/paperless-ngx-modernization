import { test, expect } from '@playwright/test'

// The E2E demo runs without external Keycloak or backend containers.
// Log in through the same UI flow that a user sees in demo mode.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('codeforces-theme', 'light'))
  await page.goto('/')
  await page.getByRole('button', { name: 'Iniciar sesión' }).click()
  await expect(page.getByRole('heading', { name: /Hola,/i })).toBeVisible()
})

test('navegación por documentos y cambio de tema', async ({ page }) => {
  const navigation = page.getByRole('navigation', { name: 'Navegación principal' })
  await expect(navigation.getByRole('link', { name: 'Documentos', exact: true })).toBeVisible()
  await navigation.getByRole('link', { name: 'Documentos', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Mis documentos' })).toBeVisible()
  await page.getByRole('link', { name: /Factura de servicios/ }).first().click()
  await expect(page.getByRole('heading', { name: /Factura de servicios/ })).toBeVisible()
  await page.getByRole('button', { name: 'Cambiar a modo oscuro' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
})

test('búsqueda integrada en el encabezado', async ({ page }) => {
  await page.getByRole('textbox', { name: 'Buscar documentos' }).fill('factura')
  await page.getByRole('textbox', { name: 'Buscar documentos' }).press('Enter')
  await expect(page).toHaveURL(/\/buscar\?q=factura/)
  await expect(page.getByRole('heading', { name: 'Encuentra lo que necesitas' })).toBeVisible()
  await expect(page.getByText('Factura de servicios - octubre')).toBeVisible()
})
