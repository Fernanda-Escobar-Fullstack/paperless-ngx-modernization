import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test, expect } from '../support/observability'
import { readOcrRoleFlags, signIn } from '../support/auth'
import { syntheticScannedPng } from '../support/synthetic-document'

const gatewayURL = process.env.E2E_GATEWAY_URL ?? 'http://localhost:8085'

test('direct OCR creates a job, returns recognized text, and downloads a searchable PDF', async ({ page, observability }) => {
  const reference = 'DIRECT OCR VALIDATION'
  const fileName = `capstone-${randomUUID().replaceAll('-', '').slice(0, 12)}.png`

  let phaseStarted = Date.now()
  await signIn(page, '/ocr')
  observability.phase('keycloak_login_and_paperless_provisioning', phaseStarted)

  const roles = await readOcrRoleFlags(page)
  test.skip(
    !roles.canExtract || !roles.canRead,
    'The E2E Keycloak user needs both ocr:extract and ocr:job-read roles for the direct OCR flow.',
  )

  await page.goto('/ocr')
  await expect(page.getByRole('heading', { name: 'OCR de documentos' })).toBeVisible()
  await page.locator('input[type="file"]').setInputFiles({
    name: fileName,
    mimeType: 'image/png',
    buffer: await syntheticScannedPng(page, `REFERENCE ${reference}`),
  })

  phaseStarted = Date.now()
  const acceptedPromise = page.waitForResponse(response => {
    try {
      return response.request().method() === 'POST' && new URL(response.url()).pathname === '/v1/ocr/jobs'
    } catch { return false }
  })
  await page.getByRole('button', { name: 'Iniciar OCR', exact: true }).click()
  const accepted = await acceptedPromise
  expect(accepted.status()).toBe(202)
  expect(accepted.headers()['content-type']).toContain('application/json')
  const job: unknown = await accepted.json()
  expect(job).toEqual(expect.objectContaining({
    jobId: expect.any(String),
    status: expect.stringMatching(/^(queued|processing|succeeded)$/),
    createdAt: expect.any(String),
  }))
  const jobId = (job as { jobId: string }).jobId
  expect(accepted.headers().location).toContain(`/v1/ocr/jobs/${jobId}`)
  observability.phase('ocr_job_accepted_by_gateway', phaseStarted)

  phaseStarted = Date.now()
  await expect(page.locator('.ocr-result .ocr-status.ocr-succeeded')).toBeVisible({ timeout: 8 * 60_000 })
  await expect(page.locator('.ocr-text')).toContainText(reference, { timeout: 30_000 })
  observability.phase('ocr_job_completed_and_text_rendered', phaseStarted)

  phaseStarted = Date.now()
  const artifactResponsePromise = page.waitForResponse(response => {
    try {
      return response.request().method() === 'GET' &&
        new URL(response.url()).pathname === `/v1/ocr/jobs/${jobId}/result/artifact`
    } catch { return false }
  })
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Descargar PDF con OCR' }).click()
  const [artifactResponse, download] = await Promise.all([artifactResponsePromise, downloadPromise])
  expect(artifactResponse.status()).toBe(200)
  expect(artifactResponse.headers()['content-type']).toContain('application/pdf')
  const downloadedPdf = await readFile(await download.path())
  expect(downloadedPdf.byteLength).toBeGreaterThan(5)
  expect(downloadedPdf.subarray(0, 5).toString()).toBe('%PDF-')
  expect(download.suggestedFilename()).toBe(`ocr-${jobId}.pdf`)
  observability.phase('searchable_pdf_artifact_downloaded', phaseStarted)
})

test('Kong denies anonymous OCR job submission with 401 and a correlation ID', async ({ page, observability }) => {
  const correlationId = `e2e-ocr-anon-${randomUUID()}`
  const startedAt = Date.now()
  const response = await page.request.post(`${gatewayURL}/v1/ocr/jobs`, {
    headers: {
      'X-Correlation-ID': correlationId,
      Accept: 'application/problem+json',
    },
  })
  const body: unknown = await response.json()
  observability.recordHttp({
    upstream: 'ocr-auth-via-kong', route: '/v1/ocr/jobs', method: 'POST',
    status: response.status(), latencyMs: Date.now() - startedAt,
    correlationId: response.headers()['x-correlation-id'],
    expectedFailure: response.status() === 401,
  })
  expect(response.status()).toBe(401)
  expect(response.headers()['x-correlation-id']).toBe(correlationId)
  expect(response.headers()['content-type']).toContain('application/problem+json')
  expect(body).toEqual(expect.objectContaining({
    status: 401, title: 'Unauthorized', code: 'UNAUTHENTICATED', detail: expect.any(String),
  }))
})
