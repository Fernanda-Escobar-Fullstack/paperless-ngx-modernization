import { expect, request as playwrightRequest, test, type APIRequestContext, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const paperlessApi = new URL(
  process.env.PAPERLESS_API_BASE_URL ?? 'http://localhost:8085/api/',
)
const apiVersion = 'application/json; version=10'

async function authenticatedApi(page: Page): Promise<APIRequestContext> {
  let resolveToken: (token: string) => void = () => undefined
  const tokenFound = new Promise<string>((resolve) => {
    resolveToken = resolve
  })
  const apiOrigin = paperlessApi.origin
  const onRequest = (browserRequest: import('@playwright/test').Request) => {
    if (new URL(browserRequest.url()).origin !== apiOrigin) return
    const authorization = browserRequest.headers()['authorization']
    if (authorization?.startsWith('Bearer ')) resolveToken(authorization.slice('Bearer '.length))
  }

  page.on('request', onRequest)
  try {
    const documentsResponse = page.waitForResponse(
      (response) =>
        response.url().includes('/api/documents/') && response.request().method() === 'GET',
    )
    await page.goto('/documents')
    await documentsResponse
    let timeoutHandle: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_, reject) => {
      timeoutHandle = setTimeout(
        () => reject(new Error('La UI no envió un Bearer token a Kong. Revisa la sesión de Keycloak.')),
        10_000,
      )
    })
    const token = await Promise.race([
      tokenFound,
      timeout,
    ])
    if (timeoutHandle) clearTimeout(timeoutHandle)
    return await playwrightRequest.newContext({
      extraHTTPHeaders: { Authorization: `Bearer ${token}`, Accept: apiVersion },
    })
  } finally {
    page.off('request', onRequest)
  }
}

test.describe('UI ↔ Paperless', () => {
  test('renders documents returned through Kong by the integrated Paperless backend (200)', async ({ page }) => {
    const documentListResponse = page.waitForResponse((response) =>
      new URL(response.url()).origin === paperlessApi.origin &&
      response.url().includes('/api/documents/') &&
      response.request().method() === 'GET',
    )

    await page.goto('/documents')
    const response = await documentListResponse

    expect(response.status()).toBe(200)
    const payload: unknown = await response.json()
    expect(payload).toMatchObject({
      count: expect.any(Number),
      results: expect.any(Array),
    })

    const body = payload as { results: Array<Record<string, unknown>> }
    if (body.results.length > 0) {
      expect(body.results[0]).toMatchObject({
        id: expect.any(Number),
        title: expect.any(String),
        created: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        mime_type: expect.any(String),
      })
    }
    await expect(page.locator('pngx-document-list')).toBeVisible()
  })

  test('validates the saved-view collection consumed by the dashboard (200)', async ({ page }) => {
    const api = await authenticatedApi(page)
    const response = await api.get(
      new URL('saved_views/?page=1&page_size=100000', paperlessApi).toString(),
    )

    try {
      expect(response.status()).toBe(200)
      const payload: unknown = await response.json()
      expect(payload).toMatchObject({ count: expect.any(Number), results: expect.any(Array) })
      const body = payload as { results: Array<Record<string, unknown>> }
      for (const view of body.results) {
        expect(view).toMatchObject({ id: expect.any(Number), name: expect.any(String) })
      }
    } finally {
      await api.dispose()
    }
  })

  test('validates 201 create and 204 delete payload lifecycle for a synthetic tag', async ({ page }) => {
    const api = await authenticatedApi(page)
    const tagName = `integration-lab-${randomUUID()}`
    let createdTagId: number | undefined

    try {
      const created = await api.post(new URL('tags/', paperlessApi).toString(), {
        data: { name: tagName, color: '#123456' },
      })

      expect(created.status()).toBe(201)
      const payload: unknown = await created.json()
      if (typeof payload === 'object' && payload !== null && 'id' in payload) {
        const id = (payload as { id?: unknown }).id
        if (typeof id === 'number') createdTagId = id
      }
      expect(payload).toMatchObject({
        id: expect.any(Number),
        name: tagName,
        color: expect.stringMatching(/^#[0-9a-fA-F]{6}$/),
        text_color: expect.stringMatching(/^#[0-9a-fA-F]{6}$/),
        children: expect.any(Array),
      })
      const deleted = await api.delete(new URL(`tags/${createdTagId}/`, paperlessApi).toString())
      expect(deleted.status()).toBe(204)
      expect(await deleted.text()).toBe('')
      createdTagId = undefined
    } finally {
      if (createdTagId !== undefined) {
        await api.delete(new URL(`tags/${createdTagId}/`, paperlessApi).toString())
      }
      await api.dispose()
    }
  })

  test('returns 400 with field validation errors for an invalid tag payload', async ({ page }) => {
    const api = await authenticatedApi(page)
    try {
      const response = await api.post(new URL('tags/', paperlessApi).toString(), {
        data: { name: '', color: 'not-a-color' },
      })

      expect(response.status()).toBe(400)
      const payload: unknown = await response.json()
      expect(payload).toMatchObject({
        name: expect.any(Array),
        color: expect.any(Array),
      })
    } finally {
      await api.dispose()
    }
  })

  test('returns 401 when the API request has no access token', async ({ request }) => {
    const response = await request.get(new URL('documents/', paperlessApi).toString(), {
      headers: { Accept: apiVersion },
    })

    expect(response.status()).toBe(401)
    expect(await response.json()).toMatchObject({
      code: 'UNAUTHENTICATED',
      status: 401,
      detail: expect.any(String),
      correlationId: expect.any(String),
    })
  })

  test('returns 404 for a document that does not exist', async ({ page }) => {
    const api = await authenticatedApi(page)
    const response = await api.get(new URL('documents/2147483647/', paperlessApi).toString())

    try {
      expect(response.status()).toBe(404)
      expect(await response.json()).toMatchObject({ detail: expect.any(String) })
    } finally {
      await api.dispose()
    }
  })

  test('keeps the UI alive when the document API responds with an injected 500', async ({ page }) => {
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))
    await page.route('**/api/documents/**', (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/problem+json',
        body: JSON.stringify({
          type: 'about:blank',
          title: 'Internal Server Error',
          status: 500,
          detail: 'Synthetic fault injected by the integration test.',
        }),
      }),
    )

    const responsePromise = page.waitForResponse(
      (response) => response.url().includes('/api/documents/') && response.status() === 500,
    )
    await page.goto('/documents')
    const response = await responsePromise

    expect(response.status()).toBe(500)
    expect(await response.json()).toMatchObject({
      type: expect.any(String),
      title: 'Internal Server Error',
      status: 500,
      detail: expect.any(String),
    })
    await expect(page.locator('pngx-document-list')).toBeVisible()
    expect(pageErrors).toEqual([])
  })
})

test.describe('ACL ↔ OCR', () => {
  const baseUrl = process.env.OCR_ACL_BASE_URL ?? 'http://localhost:8085'
  const apiKey = process.env.OCR_ACL_API_KEY
  const analyzePath = '/azure/documentintelligence/documentModels/prebuilt-read:analyze?api-version=2024-11-30'
  const resultPath = (modelId: string, resultId: string) =>
    `/documentintelligence/documentModels/${modelId}/analyzeResults/${resultId}`

  // Playwright includes request headers in connection errors. Sanitize authenticated
  // calls so a failing test cannot print the ACL key in its call log.
  async function postAuthenticated(
    requestContext: APIRequestContext,
    url: string,
    options: Parameters<APIRequestContext['post']>[1],
  ) {
    try {
      return await requestContext.post(url, options)
    } catch {
      throw new Error('Authenticated OCR request failed before receiving a response. Check that Kong and the ACL are reachable; request details are suppressed.')
    }
  }

  async function getAuthenticated(
    requestContext: APIRequestContext,
    url: string,
    options: Parameters<APIRequestContext['get']>[1],
  ) {
    try {
      return await requestContext.get(url, options)
    } catch {
      throw new Error('Authenticated OCR request failed before receiving a response. Check that Kong and the ACL are reachable; request details are suppressed.')
    }
  }

  function authHeaders(extra: Record<string, string> = {}) {
    return { 'Ocp-Apim-Subscription-Key': apiKey!, ...extra }
  }

  function expectAzureError(body: unknown, code: string) {
    expect(body).toMatchObject({
      error: { code, message: expect.any(String) },
    })
  }

  test.beforeAll(() => {
    const url = new URL(baseUrl)
    if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname)) {
      throw new Error('OCR_ACL_BASE_URL must point to a local host for this test suite.')
    }
  })

  test('returns Azure-compatible 401 when the ACL API key is missing', async ({ request }) => {
    const response = await request.post(`${baseUrl}${analyzePath}`, {
      data: {},
      headers: { 'Content-Type': 'application/json' },
    })

    expect(response.status()).toBe(401)
    expect(await response.json()).toMatchObject({
      error: { code: 'Unauthorized', message: expect.any(String) },
    })

    const invalidKey = await request.post(`${baseUrl}${analyzePath}`, {
      data: {},
      headers: {
        'Content-Type': 'application/json',
        'Ocp-Apim-Subscription-Key': 'integration-test-invalid-key',
      },
    })
    expect(invalidKey.status()).toBe(401)
    expectAzureError(await invalidKey.json(), 'Unauthorized')
  })

  test('validates API version, operation and model with 400 and 404', async ({ request }) => {
    test.skip(!apiKey, 'Set OCR_ACL_API_KEY to run authenticated ACL contract checks.')

    const missingVersion = await postAuthenticated(request,
      `${baseUrl}/azure/documentintelligence/documentModels/prebuilt-read:analyze`,
      { data: {}, headers: authHeaders() },
    )
    expect(missingVersion.status()).toBe(400)
    expectAzureError(await missingVersion.json(), 'InvalidRequest')

    const unsupportedVersion = await postAuthenticated(request,
      `${baseUrl}/azure/documentintelligence/documentModels/prebuilt-read:analyze?api-version=2023-07-31`,
      { data: {}, headers: authHeaders() },
    )
    expect(unsupportedVersion.status()).toBe(400)
    expectAzureError(await unsupportedVersion.json(), 'InvalidRequest')

    const unknownModel = await postAuthenticated(request,
      `${baseUrl}/azure/documentintelligence/documentModels/unknown-model:analyze?api-version=2024-11-30`,
      { data: {}, headers: authHeaders() },
    )
    expect(unknownModel.status()).toBe(404)
    expectAzureError(await unknownModel.json(), 'ModelNotFound')

    const unknownOperation = await postAuthenticated(request,
      `${baseUrl}/azure/documentintelligence/documentModels/prebuilt-read:unsupported?api-version=2024-11-30`,
      { data: {}, headers: authHeaders() },
    )
    expect(unknownOperation.status()).toBe(404)
    expectAzureError(await unknownOperation.json(), 'NotFound')
  })

  test('validates malformed body, source and unsupported document type', async ({ request }) => {
    test.skip(!apiKey, 'Set OCR_ACL_API_KEY to run authenticated ACL contract checks.')
    const url = `${baseUrl}${analyzePath}`

    const malformedJson = await postAuthenticated(request, url, {
      // A Buffer sends the bytes verbatim instead of allowing JSON serialization.
      data: Buffer.from('{'),
      headers: authHeaders({ 'Content-Type': 'application/json' }),
    })
    const malformedJsonBody: unknown = await malformedJson.json().catch(() => undefined)
    expect(
      malformedJson.status(),
      `Expected Azure-compatible 400; response body: ${JSON.stringify(malformedJsonBody)}`,
    ).toBe(400)
    expectAzureError(malformedJsonBody, 'InvalidRequest')

    for (const data of [{}, { urlSource: 'https://example.invalid/document.pdf' }, { base64Source: '' }]) {
      const missingSource = await postAuthenticated(request, url, {
        data,
        headers: authHeaders(),
      })
      expect(missingSource.status()).toBe(400)
      expectAzureError(await missingSource.json(), 'InvalidRequest')
    }

    const invalidBase64 = await postAuthenticated(request, url, {
      data: { base64Source: 'not valid base64!!!' },
      headers: authHeaders(),
    })
    expect(invalidBase64.status()).toBe(400)
    expectAzureError(await invalidBase64.json(), 'InvalidRequest')

    const unsupportedDocument = await postAuthenticated(request, url, {
      data: { base64Source: Buffer.from('plain text is not a document').toString('base64') },
      headers: authHeaders(),
    })
    expect(unsupportedDocument.status()).toBe(415)
    expectAzureError(await unsupportedDocument.json(), 'UnsupportedMediaType')
  })

  test('requires the API key for analyze results and PDF artifacts', async ({ request }) => {
    const resultId = randomUUID()
    for (const url of [
      `${baseUrl}${resultPath('prebuilt-read', resultId)}?api-version=2024-11-30`,
      `${baseUrl}${resultPath('prebuilt-read', resultId)}/pdf?api-version=2024-11-30`,
    ]) {
      const response = await request.get(url)
      expect(response.status()).toBe(401)
      expectAzureError(await response.json(), 'Unauthorized')
    }
  })

  test('returns contract errors for invalid or expired result references', async ({ request }) => {
    test.skip(!apiKey, 'Set OCR_ACL_API_KEY to run authenticated ACL contract checks.')
    const resultId = randomUUID()

    const badVersion = await getAuthenticated(request,
      `${baseUrl}/documentintelligence/documentModels/prebuilt-read/analyzeResults/${resultId}?api-version=2023-07-31`,
      { headers: authHeaders() },
    )
    expect(badVersion.status()).toBe(400)
    expectAzureError(await badVersion.json(), 'InvalidRequest')

    const unknownModel = await getAuthenticated(request,
      `${baseUrl}${resultPath('unknown-model', resultId)}?api-version=2024-11-30`,
      { headers: authHeaders() },
    )
    expect(unknownModel.status()).toBe(404)
    expectAzureError(await unknownModel.json(), 'ModelNotFound')

    const missingResult = await getAuthenticated(request,
      `${baseUrl}${resultPath('prebuilt-read', resultId)}?api-version=2024-11-30`,
      { headers: authHeaders() },
    )
    expect(missingResult.status()).toBe(404)
    expectAzureError(await missingResult.json(), 'ResultNotFound')

    const missingPdf = await getAuthenticated(request,
      `${baseUrl}${resultPath('prebuilt-read', resultId)}/pdf?api-version=2024-11-30`,
      { headers: authHeaders() },
    )
    expect(missingPdf.status()).toBe(404)
    expectAzureError(await missingPdf.json(), 'ResultNotFound')
  })

  test('accepts, polls, maps and returns a searchable PDF for a synthetic document', async ({ request }) => {
    test.skip(!apiKey, 'Set OCR_ACL_API_KEY to run the real ACL → OCR flow.')
    const timeoutMs = Number(process.env.OCR_TEST_TIMEOUT_MS ?? 360_000)
    const headers = authHeaders({
      'X-Correlation-ID': `lab-${randomUUID()}`,
      'Content-Type': 'application/json',
    })
    const fixturePath = resolve(__dirname, '../../../services/ocr/ocr-test-document.pdf')
    const pdf = await readFile(fixturePath)
    const submitted = await postAuthenticated(request, `${baseUrl}${analyzePath}`, {
      headers,
      data: { base64Source: pdf.toString('base64') },
      timeout: 30_000,
    })

    expect(submitted.status()).toBe(202)
    expect(submitted.headers()['x-correlation-id']).toBe(headers['X-Correlation-ID'])
    const initialPayload: unknown = await submitted.json()
    expect(initialPayload).toMatchObject({ status: 'running' })
    const operationLocation = submitted.headers()['operation-location']
    expect(operationLocation).toBeTruthy()
    expect(submitted.headers()['retry-after']).toBeTruthy()

    // The ACL advertises an in-network Kong URL; preserve its route but poll via the local host URL.
    const operationUrl = new URL(operationLocation!)
    const resultUrl = new URL(operationUrl.pathname + operationUrl.search, baseUrl)
    const deadline = Date.now() + timeoutMs
    let resultResponse
    let resultPayload: Record<string, unknown> | undefined

    while (Date.now() < deadline) {
      resultResponse = await getAuthenticated(request, resultUrl.toString(), { headers, timeout: 15_000 })
      expect(resultResponse.status()).toBe(200)
      resultPayload = await resultResponse.json()
      const status = resultPayload?.status
      if (status === 'succeeded' || status === 'failed') break
      expect(status).toBe('running')
      await new Promise((resolve) => setTimeout(resolve, 1_000))
    }

    expect(resultPayload?.status).toBe('succeeded')
    expect(resultPayload).toMatchObject({
      status: 'succeeded',
      createdDateTime: expect.any(String),
      lastUpdatedDateTime: expect.any(String),
      analyzeResult: {
        apiVersion: '2024-11-30',
        modelId: 'prebuilt-read',
        stringIndexType: 'unicodeCodePoint',
        content: expect.any(String),
        pages: expect.any(Array),
      },
    })
    const analyzeResult = resultPayload?.analyzeResult as { content: string }
    expect(analyzeResult.content.trim().length).toBeGreaterThan(0)
    for (const timestamp of [
      resultPayload?.createdDateTime,
      resultPayload?.lastUpdatedDateTime,
    ]) {
      expect(timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/)
      expect(Date.parse(timestamp as string)).not.toBeNaN()
    }

    const artifactUrl = new URL(`${resultUrl.pathname}/pdf${resultUrl.search}`, baseUrl)
    const artifact = await getAuthenticated(request, artifactUrl.toString(), { headers, timeout: 30_000 })
    expect(artifact.status()).toBe(200)
    expect(artifact.headers()['content-type']).toContain('application/pdf')
    expect((await artifact.body()).subarray(0, 5).toString('ascii')).toBe('%PDF-')
  })
})
