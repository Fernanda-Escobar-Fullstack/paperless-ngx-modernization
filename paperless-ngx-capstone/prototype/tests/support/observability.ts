import { test as base, type Page, type TestInfo } from '@playwright/test'
import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

type HttpSample = {
  upstream: string
  route: string
  method: string
  status: number | null
  latencyMs: number
  correlationId?: string
  expectedFailure?: boolean
}
type FlowSample = { phase: string; durationMs: number; outcome: 'ok' | 'error' }
type MetricEvent = { timestamp: string; event: string; scenario: string; [key: string]: unknown }

function classify(urlValue: string, method = 'GET'): { upstream: string; route: string } | undefined {
  let url: URL
  try { url = new URL(urlValue) } catch { return undefined }
  if (!['localhost', '127.0.0.1', '[::1]', '::1'].includes(url.hostname)) return undefined
  const path = url.pathname
    .replace(/\/[0-9]+(?=\/|$)/g, '/{id}')
    .replace(/\/[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}(?=\/|$)/gi, '/{id}')
  if (url.port === '8080') return { upstream: 'keycloak', route: path }
  if (url.port !== '8085') return undefined
  if (method === 'DELETE' && path.startsWith('/api/documents/')) return { upstream: 'paperless-document-delete-via-kong', route: path }
  if (path.startsWith('/v1/search/')) return { upstream: 'search-via-kong', route: path }
  if (path.startsWith('/v1/ocr/')) return { upstream: 'ocr-via-kong', route: path }
  if (path.startsWith('/api/documents/post_document')) return { upstream: 'paperless-upload-via-kong', route: path }
  if (path.startsWith('/api/tasks/')) return { upstream: 'paperless-task-via-kong', route: path }
  if (path.startsWith('/api/documents/')) return { upstream: 'paperless-documents-via-kong', route: path }
  if (path.startsWith('/api/')) return { upstream: 'paperless-api-via-kong', route: path }
  if (path === '/healthz') return { upstream: 'kong', route: path }
  return undefined
}

function percentile(values: number[], fraction: number): number {
  if (!values.length) return 0
  const ordered = [...values].sort((a, b) => a - b)
  return Math.round(ordered[Math.min(ordered.length - 1, Math.ceil(ordered.length * fraction) - 1)])
}

export class E2EObservability {
  readonly scenario: string
  private readonly http: HttpSample[] = []
  private readonly phases: FlowSample[] = []
  private readonly startedAt = Date.now()
  private readonly logPath = resolve(process.env.E2E_RESULTS_DIR ?? 'results', 'observability.jsonl')

  constructor(scenario: string) {
    this.scenario = scenario
  }

  attach(page: Page): void {
    const starts = new WeakMap<object, number>()
    page.on('request', request => {
      if (classify(request.url(), request.method())) starts.set(request, Date.now())
    })
    page.on('response', response => {
      const request = response.request()
      const target = classify(request.url(), request.method())
      if (!target) return
      const now = Date.now()
      const duration = Math.max(0, now - (starts.get(request) ?? now))
      const correlationId = request.headers()['x-correlation-id']
      const sample: HttpSample = {
        ...target, method: request.method(), status: response.status(), latencyMs: duration,
        ...(correlationId ? { correlationId } : {}),
      }
      this.http.push(sample)
      this.emit({ event: 'http.response', ...sample })
    })
    page.on('requestfailed', request => {
      const target = classify(request.url(), request.method())
      if (!target) return
      const duration = Math.max(0, Date.now() - (starts.get(request) ?? Date.now()))
      const sample: HttpSample = { ...target, method: request.method(), status: null, latencyMs: duration }
      this.http.push(sample)
      this.emit({ event: 'http.request_failed', ...sample, failureClass: 'network_or_upstream_failure' })
    })
    page.on('pageerror', error => this.emit({ event: 'browser.page_error', errorType: error.name }))
  }

  phase(phase: string, startedAt: number, outcome: 'ok' | 'error' = 'ok'): void {
    const sample = { phase, durationMs: Math.max(0, Date.now() - startedAt), outcome } as const
    this.phases.push(sample)
    this.emit({ event: 'flow.phase', ...sample })
  }

  recordHttp(sample: HttpSample): void {
    this.http.push(sample)
    this.emit({ event: 'http.response', ...sample })
  }

  summary(): Record<string, unknown> {
    const upstreams = [...new Set(this.http.map(sample => sample.upstream))].sort()
    const byUpstream = Object.fromEntries(upstreams.map(upstream => {
      const samples = this.http.filter(sample => sample.upstream === upstream)
      const durations = samples.map(sample => sample.latencyMs)
      const httpErrors = samples.filter(sample => sample.status === null || sample.status >= 400)
      const expectedErrors = httpErrors.filter(sample => sample.expectedFailure).length
      const errors = httpErrors.length - expectedErrors
      const statusCodes = Object.fromEntries([...new Set(samples.map(sample => sample.status))]
        .sort((left, right) => (left ?? 0) - (right ?? 0))
        .map(status => [status === null ? 'network_failure' : String(status), samples.filter(sample => sample.status === status).length]))
      return [upstream, {
        requests: samples.length,
        statusCodes,
        httpErrorResponses: httpErrors.length,
        expectedHttpErrors: expectedErrors,
        errors,
        errorRate: samples.length ? Number((errors / samples.length).toFixed(4)) : 0,
        meanLatencyMs: durations.length ? Math.round(durations.reduce((sum, item) => sum + item, 0) / durations.length) : 0,
        p95LatencyMs: percentile(durations, 0.95),
      }]
    }))
    const httpErrors = this.http.filter(sample => sample.status === null || sample.status >= 400)
    const expectedErrors = httpErrors.filter(sample => sample.expectedFailure).length
    const unexpectedErrors = httpErrors.length - expectedErrors
    return {
      scenario: this.scenario, durationMs: Date.now() - this.startedAt,
      requestCount: this.http.length,
      httpErrorResponseCount: httpErrors.length,
      expectedHttpErrorCount: expectedErrors,
      errorCount: unexpectedErrors,
      errorRate: this.http.length ? Number((unexpectedErrors / this.http.length).toFixed(4)) : 0,
      upstreams: byUpstream, phases: this.phases,
    }
  }

  async attachReport(info: TestInfo): Promise<void> {
    const snapshot = { ...this.summary(), testStatus: info.status, expectedStatus: info.expectedStatus }
    if (info.status !== info.expectedStatus) this.emit({ event: 'test.failed', status: info.status, expectedStatus: info.expectedStatus })
    const body = Buffer.from(JSON.stringify(snapshot, null, 2))
    await info.attach('e2e-observability.json', { body, contentType: 'application/json' })
    this.emit({ event: 'test.summary', ...snapshot })
    console.log(`E2E_SCENARIO_SUMMARY ${JSON.stringify(snapshot)}`)
  }

  private emit(value: Record<string, unknown>): void {
    mkdirSync(dirname(this.logPath), { recursive: true })
    const event: MetricEvent = { timestamp: new Date().toISOString(), scenario: this.scenario, ...value } as MetricEvent
    appendFileSync(this.logPath, `${JSON.stringify(event)}\n`, 'utf8')
  }
}

type Fixtures = { observability: E2EObservability }
export const test = base.extend<Fixtures>({
  observability: async ({ page }, use, testInfo) => {
    const observer = new E2EObservability(testInfo.title)
    observer.attach(page)
    await use(observer)
    await observer.attachReport(testInfo)
  },
})
export { expect } from '@playwright/test'
