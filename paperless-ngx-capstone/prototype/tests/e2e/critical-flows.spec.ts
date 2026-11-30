import { randomUUID } from 'node:crypto'
import { test, expect } from '../support/observability'
import { signIn } from '../support/auth'
import { syntheticScannedPng } from '../support/synthetic-document'

const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:5173'
const gatewayURL = process.env.E2E_GATEWAY_URL ?? 'http://localhost:8085'

test('uploads, processes, searches, and removes a synthetic document across Paperless and Search', async ({ page, observability }) => {
  const reference = `E2E${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`
  const fileName = `capstone-${reference}.png`
  let documentId: number | undefined
  let documentDeleted = false

  try {
    let phaseStarted = Date.now()
    await signIn(page, '/documentos')
    observability.phase('keycloak_login_and_paperless_provisioning', phaseStarted)

    await page.goto('/documentos')
    await expect(page.getByRole('heading', { name: 'Mis documentos' })).toBeVisible()
    await page.getByRole('button', { name: 'Subir documento', exact: true }).click()
    const buffer = await syntheticScannedPng(page, `REFERENCE ${reference}`)
    await page.locator('input[type="file"]').setInputFiles({ name: fileName, mimeType: 'image/png', buffer })
    await expect(page.getByText('1 archivo listo')).toBeVisible()

    phaseStarted = Date.now()
    const uploadAccepted = page.waitForResponse(response => {
      try { return new URL(response.url()).pathname === '/api/documents/post_document/' } catch { return false }
    })
    await page.getByRole('button', { name: 'Subir documento', exact: true }).last().click()
    const uploadResponse = await uploadAccepted
    expect(uploadResponse.status()).toBe(200)
    expect(typeof await uploadResponse.json()).toBe('string')
    const uploadItem = page.locator('.upload-item').filter({ hasText: fileName })
    await expect(uploadItem).toContainText('Documento listo', { timeout: 8 * 60_000 })
    const documentLink = uploadItem.getByRole('link', { name: 'Ver documento' })
    const documentHref = await documentLink.getAttribute('href')
    const match = documentHref?.match(/\/documentos\/(\d+)/)
    expect(match, 'Paperless upload task should provide the created document link').not.toBeNull()
    documentId = Number(match![1])
    expect(Number.isSafeInteger(documentId)).toBeTruthy()
    observability.phase('paperless_upload_and_ocr_processing', phaseStarted)

    phaseStarted = Date.now()
    await documentLink.click()
    await expect(page.locator('.eyebrow').filter({ hasText: 'DETALLES DEL DOCUMENTO' })).toBeVisible()
    await page.getByRole('tab', { name: 'Texto reconocido' }).click()
    await expect(page.getByRole('article', { name: 'Texto reconocido del documento' })).toContainText(reference, { timeout: 60_000 })
    observability.phase('ocr_text_visible_in_document_details', phaseStarted)

    phaseStarted = Date.now()
    const searchURL = new URL('/buscar', baseURL)
    searchURL.searchParams.set('q', reference)
    const isSearchResponse = (response: import('@playwright/test').Response) => {
      try { return new URL(response.url()).pathname === '/v1/search/documents' } catch { return false }
    }
    let firstSearch = true
    let indexed = false
    const deadline = Date.now() + 5 * 60_000
    while (Date.now() < deadline && !indexed) {
      const searchResponsePromise = page.waitForResponse(isSearchResponse)
      if (firstSearch) {
        firstSearch = false
        await page.goto(searchURL.toString())
      } else {
        await page.reload()
      }
      const searchResponse = await searchResponsePromise
      expect(searchResponse.status()).toBe(200)
      const payload: unknown = await searchResponse.json()
      expect(payload).toEqual(expect.objectContaining({
        items: expect.any(Array),
        pagination: expect.objectContaining({
          page: expect.any(Number), pageSize: expect.any(Number),
          totalItems: expect.any(Number), totalPages: expect.any(Number),
          total: expect.any(Number),
        }),
      }))
      const items = (payload as { items: Array<{ documentId?: unknown; title?: unknown; score?: unknown; updatedAt?: unknown }> }).items
      const indexedHit = items.find(item => item.documentId === documentId)
      if (indexedHit) {
        expect(indexedHit).toEqual(expect.objectContaining({
          documentId, title: expect.any(String), score: expect.any(Number), updatedAt: expect.any(String),
        }))
        indexed = true
      } else {
        await page.waitForTimeout(10_000)
      }
    }
    const searchResult = page.locator(`a[href="/documentos/${documentId}"]`)
    expect(indexed, 'Search API should eventually return the indexed document').toBeTruthy()
    await expect(searchResult, 'Search ACL indexing should eventually expose the uploaded document to its owner').toHaveCount(1, { timeout: 5_000 })
    await expect(searchResult).toContainText(reference)
    observability.phase('search_acl_indexing_and_ui_result', phaseStarted)

    phaseStarted = Date.now()
    await searchResult.click()
    await expect(page.locator('.eyebrow').filter({ hasText: 'DETALLES DEL DOCUMENTO' })).toBeVisible()
    await page.getByRole('button', { name: 'Eliminar', exact: true }).click()
    const deleteDialog = page.getByRole('dialog')
    await expect(deleteDialog).toContainText('¿Eliminar definitivamente')
    const deleteResponsePromise = page.waitForResponse(response => {
      try {
        return response.request().method() === 'DELETE' &&
          new URL(response.url()).pathname === `/api/documents/${documentId}/`
      } catch { return false }
    })
    await deleteDialog.getByRole('button', { name: 'Sí, eliminar' }).click()
    const deleteResponse = await deleteResponsePromise
    expect([200, 204]).toContain(deleteResponse.status())
    documentDeleted = true
    // The success dialog is intentionally brief before the app navigates back to the library.
    // Assert the stable outcome here; Search de-indexing below verifies the downstream effect.
    await expect(page).toHaveURL(/\/documentos\/?$/)
    observability.phase('paperless_document_deleted_from_ui', phaseStarted)

    phaseStarted = Date.now()
    firstSearch = true
    indexed = true
    const deindexDeadline = Date.now() + 5 * 60_000
    while (Date.now() < deindexDeadline && indexed) {
      const searchResponsePromise = page.waitForResponse(isSearchResponse)
      if (firstSearch) {
        firstSearch = false
        await page.goto(searchURL.toString())
      } else {
        await page.reload()
      }
      const searchResponse = await searchResponsePromise
      expect(searchResponse.status()).toBe(200)
      const payload = await searchResponse.json() as { items: Array<{ documentId?: unknown }> }
      indexed = payload.items.some(item => item.documentId === documentId)
      if (indexed) await page.waitForTimeout(10_000)
    }
    expect(indexed, 'Search should eventually remove the deleted document from its index').toBeFalsy()
    await expect(page.getByText('Sin resultados')).toBeVisible({ timeout: 30_000 })
    observability.phase('search_acl_deindexing_and_ui_empty_state', phaseStarted)
  } finally {
    if (documentId && !documentDeleted) {
      const correlationId = `e2e-cleanup-${randomUUID()}`
      const response = await page.evaluate(async ({ id, correlationId }) => {
        const token = sessionStorage.getItem('kc_token')
        if (!token) return { status: 0 }
        const result = await fetch(`http://localhost:8085/api/documents/${id}/`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}`, 'X-Correlation-ID': correlationId },
          credentials: 'omit',
        })
        return { status: result.status, correlationId: result.headers.get('X-Correlation-ID') ?? correlationId }
      }, { id: documentId, correlationId })
      expect([200, 204]).toContain(response.status)
    }
  }
})

test('Kong rejects anonymous Search requests and returns a correlation ID', async ({ page, observability }) => {
  const correlationId = `e2e-anon-${randomUUID()}`
  const startedAt = Date.now()
  const response = await page.request.get(`${gatewayURL}/v1/search/documents?q=contract`, {
    headers: { 'X-Correlation-ID': correlationId, Accept: 'application/json' },
  })
  const latencyMs = Date.now() - startedAt
  const contentType = response.headers()['content-type'] ?? ''
  const responseCorrelation = response.headers()['x-correlation-id']
  const body: unknown = await response.json()
  observability.recordHttp({
    upstream: 'search-auth-via-kong', route: '/v1/search/documents', method: 'GET',
    status: response.status(), latencyMs, correlationId: responseCorrelation,
    expectedFailure: response.status() === 401,
  })
  expect(response.status()).toBe(401)
  expect(responseCorrelation).toBe(correlationId)
  expect(contentType).toContain('application/problem+json')
  expect(body).toEqual(expect.objectContaining({
    status: 401, title: 'Unauthorized', code: 'UNAUTHENTICATED', detail: expect.any(String),
  }))
})
