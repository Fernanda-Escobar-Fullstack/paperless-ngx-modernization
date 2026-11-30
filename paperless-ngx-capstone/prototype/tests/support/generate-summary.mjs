import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const resultsDirectory = resolve(process.env.E2E_RESULTS_DIR ?? 'results')
const logPath = resolve(resultsDirectory, 'observability.jsonl')
const reportPath = resolve(resultsDirectory, 'summary.md')

function displayScenario(summary) {
  const name = String(summary.scenario ?? 'Unnamed scenario')
  if (name === 'paperless-upload-ocr-search' && summary.upstreams?.['search-auth-via-kong']) {
    return 'Anonymous Search authorization'
  }
  if (name === 'paperless-upload-ocr-search') return 'Authenticated upload → OCR → Search'
  if (name.startsWith('uploads, processes, searches, and removes')) return 'Paperless lifecycle → OCR → Search → delete'
  if (name.startsWith('direct OCR creates a job')) return 'Direct OCR job lifecycle'
  if (name.startsWith('Kong rejects anonymous Search')) return 'Anonymous Search authorization'
  if (name.startsWith('Kong denies anonymous OCR')) return 'Anonymous OCR authorization'
  return name
}

function formatDuration(milliseconds) {
  const value = Number(milliseconds)
  if (!Number.isFinite(value)) return '—'
  if (value < 1_000) return `${Math.round(value)} ms`
  return `${(value / 1_000).toFixed(2)} s`
}

function formatRate(rate) {
  const value = Number(rate)
  return Number.isFinite(value) ? `${(value * 100).toFixed(2)}%` : '—'
}

function safeCell(value) {
  return String(value ?? '—').replaceAll('|', '\\|').replaceAll('\n', ' ')
}

function percentile(values, fraction) {
  if (values.length === 0) return 0
  const sorted = [...values].sort((left, right) => left - right)
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)]
}

function normalizeSummary(summary, scenarioEvents) {
  const isAnonymousScenario = displayScenario(summary) === 'Anonymous Search authorization'
  const hasLegacyCleanupMetric = Boolean(summary.upstreams?.['paperless-cleanup-via-kong'])
  const knownUpstreams = new Set(Object.keys(summary.upstreams ?? {}))
  const requestEvents = scenarioEvents.filter(event => event.event === 'http.response' || event.event === 'http.request_failed')
    .filter(event => knownUpstreams.has(event.upstream))
  const isDuplicateCleanup = event => hasLegacyCleanupMetric
    && event.upstream === 'paperless-documents-via-kong'
    && event.method === 'DELETE'
  const uniqueRequestEvents = requestEvents.filter(event => !isDuplicateCleanup(event))
  const upstreams = Object.fromEntries(Object.entries(summary.upstreams ?? {}).map(([name, metrics]) => {
    const upstreamEvents = requestEvents.filter(event => event.upstream === name && !isDuplicateCleanup(event))
    const requests = upstreamEvents.length || Number(metrics.requests ?? 0)
    const observedStatusCodes = Object.fromEntries(upstreamEvents.reduce((counts, event) => {
      const status = event.status === null ? 'network_failure' : String(event.status)
      counts.set(status, (counts.get(status) ?? 0) + 1)
      return counts
    }, new Map()))
    const observedErrors = upstreamEvents.filter(event => event.status === null || Number(event.status) >= 400)
    const observedExpectedErrors = observedErrors.filter(event => event.expectedFailure === true
      || (isAnonymousScenario && Number(event.status) === 401))
    const observedUnexpectedErrors = observedErrors.length - observedExpectedErrors.length
    const httpErrorResponses = upstreamEvents.length > 0
      ? observedErrors.length
      : Number(metrics.httpErrorResponses ?? metrics.errors ?? 0)
    const expectedHttpErrors = upstreamEvents.length > 0
      ? observedExpectedErrors.length
      : Number(metrics.expectedHttpErrors ?? (isAnonymousScenario ? httpErrorResponses : 0))
    const errors = upstreamEvents.length > 0
      ? observedUnexpectedErrors
      : metrics.httpErrorResponses !== undefined
        ? Number(metrics.errors ?? 0)
        : Math.max(0, Number(metrics.errors ?? 0) - expectedHttpErrors)
    const latencies = upstreamEvents.map(event => Number(event.latencyMs)).filter(Number.isFinite)
    const statusCodes = Object.keys(observedStatusCodes).length > 0 ? observedStatusCodes : metrics.statusCodes ?? (
      isAnonymousScenario && name === 'search-auth-via-kong' && expectedHttpErrors > 0
        ? { '401': expectedHttpErrors }
        : {}
    )
    return [name, {
      ...metrics,
      requests,
      httpErrorResponses,
      expectedHttpErrors,
      errors,
      errorRate: requests ? Number((errors / requests).toFixed(4)) : 0,
      meanLatencyMs: latencies.length > 0
        ? Math.round(latencies.reduce((total, latency) => total + latency, 0) / latencies.length)
        : Number(metrics.meanLatencyMs ?? 0),
      p95LatencyMs: latencies.length > 0 ? percentile(latencies, 0.95) : Number(metrics.p95LatencyMs ?? 0),
      statusCodes,
    }]
  }))
  const requestCount = uniqueRequestEvents.length || Number(summary.requestCount ?? 0)
  const legacyHttpErrorCount = Number(summary.errorCount ?? 0)
  const hasSeparatedErrorCounts = summary.httpErrorResponseCount !== undefined
  const httpErrorResponseCount = Number(summary.httpErrorResponseCount ?? legacyHttpErrorCount)
  const expectedHttpErrorCount = Number(summary.expectedHttpErrorCount ?? (isAnonymousScenario ? httpErrorResponseCount : 0))
  const unexpectedErrorCount = hasSeparatedErrorCounts
    ? legacyHttpErrorCount
    : Math.max(0, httpErrorResponseCount - expectedHttpErrorCount)

  return {
    ...summary,
    displayName: displayScenario(summary),
    requestCount,
    httpErrorResponseCount,
    expectedHttpErrorCount,
    unexpectedErrorCount,
    errorRate: Number(summary.errorRate ?? (requestCount ? unexpectedErrorCount / requestCount : 0)),
    upstreams,
  }
}

function renderRun(summaries, runCompletedAt) {
  const normalized = summaries.map(({ summary, events }) => normalizeSummary(summary, events))
  const passed = normalized.filter(summary => summary.testStatus === 'passed').length
  const failed = normalized.length - passed
  const totalRequests = normalized.reduce((total, summary) => total + summary.requestCount, 0)
  const unexpectedErrors = normalized.reduce((total, summary) => total + summary.unexpectedErrorCount, 0)
  const overallStatus = failed === 0 && normalized.length > 0 ? 'PASSED' : 'FAILED'
  const lines = [
    '# End-to-End Test Metrics',
    '',
    `- **Latest test summary (UTC):** ${runCompletedAt}`,
    `- **Overall result:** ${overallStatus} (${passed}/${normalized.length} scenarios passed)`,
    `- **Requests observed:** ${totalRequests}`,
    `- **Unexpected HTTP/network errors:** ${unexpectedErrors}`,
    '',
    '## Scenario overview',
    '',
    '| Scenario | Result | Duration | Requests | HTTP error responses | Expected errors | Unexpected errors |',
    '|---|---:|---:|---:|---:|---:|---:|',
  ]

  for (const summary of normalized) {
    lines.push(`| ${safeCell(summary.displayName)} | ${safeCell(String(summary.testStatus ?? 'unknown').toUpperCase())} | ${formatDuration(summary.durationMs)} | ${summary.requestCount} | ${summary.httpErrorResponseCount} | ${summary.expectedHttpErrorCount} | ${summary.unexpectedErrorCount} |`)
  }

  for (const [index, summary] of normalized.entries()) {
    lines.push('', `## ${index + 1}. ${safeCell(summary.displayName)}`, '')
    lines.push(
      `- **Result:** ${safeCell(String(summary.testStatus ?? 'unknown').toUpperCase())}`,
      `- **Scenario duration:** ${formatDuration(summary.durationMs)}`,
      `- **Requests:** ${summary.requestCount}`,
      `- **Unexpected error rate:** ${formatRate(summary.errorRate)}`,
    )

    const phases = Array.isArray(summary.phases) ? summary.phases : []
    if (phases.length > 0) {
      lines.push('', '### Flow phases', '', '| Phase | Result | Duration |', '|---|---:|---:|')
      for (const phase of phases) {
        const phaseName = String(phase.phase ?? 'phase').replaceAll('_', ' ')
        lines.push(`| ${safeCell(phaseName)} | ${safeCell(String(phase.outcome ?? 'unknown').toUpperCase())} | ${formatDuration(phase.durationMs)} |`)
      }
    } else {
      lines.push('', '**Flow phases:** This scenario validates the expected authorization response; it has no multi-step processing phases.')
    }

    lines.push('', '### Latency and HTTP status by upstream', '', '| Upstream | Requests | Status codes | Expected HTTP errors | Unexpected errors | Error rate | Mean latency | p95 latency |', '|---|---:|---|---:|---:|---:|---:|---:|')
    for (const [upstreamName, metrics] of Object.entries(summary.upstreams)) {
      const statusCodes = metrics.statusCodes && Object.keys(metrics.statusCodes).length > 0
        ? Object.entries(metrics.statusCodes).map(([code, count]) => `${code}: ${count}`).join(', ')
        : 'Not captured in this run'
      lines.push(`| ${safeCell(upstreamName)} | ${Number(metrics.requests ?? 0)} | ${safeCell(statusCodes)} | ${Number(metrics.expectedHttpErrors ?? 0)} | ${Number(metrics.errors ?? 0)} | ${formatRate(metrics.errorRate)} | ${formatDuration(metrics.meanLatencyMs)} | ${formatDuration(metrics.p95LatencyMs)} |`)
    }

    if (summary.displayName === 'Anonymous Search authorization' || summary.displayName === 'Anonymous OCR authorization') {
      lines.push('', '> The `401 Unauthorized` response is expected for this scenario and is counted as an expected HTTP error, not as a test failure.')
    }
  }

  lines.push(
    '',
    '## Metric definitions and limits',
    '',
    '- **Request latency** is measured in the browser from request dispatch to response receipt. It includes the local UI, SSH tunnel (when used), gateway, and upstream path; it is not server-only latency.',
    '- **Phase duration** measures the whole user-visible phase. Upload/OCR includes waiting for Paperless processing; Search includes eventual-consistency polling until the document appears.',
    '- **p95** uses the nearest-rank percentile over the requests observed for that upstream in this scenario.',
    '- **Unexpected error rate** excludes responses explicitly expected by the scenario. Network failures and unanticipated HTTP 4xx/5xx responses count as errors.',
    '- These are measurements from this E2E run, not a load or capacity benchmark. They should not be interpreted as production SLOs.',
    '',
  )
  return lines.join('\n')
}

export async function generateSummary() {
  let content
  try {
    content = await readFile(logPath, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }

  const events = content.split(/\r?\n/).filter(Boolean).flatMap(line => {
    try {
      return [JSON.parse(line)]
    } catch {
      return []
    }
  })
  const summaries = []
  let scenarioEvents = []
  for (const event of events) {
    if (event.event === 'test.summary') {
      summaries.push({ summary: event, events: scenarioEvents })
      scenarioEvents = []
    } else {
      scenarioEvents.push(event)
    }
  }

  if (summaries.length === 0) return false
  const runCompletedAt = summaries.at(-1)?.summary?.timestamp ?? new Date().toISOString()
  await writeFile(reportPath, renderRun(summaries, runCompletedAt), 'utf8')
  console.log(`Readable scenario metrics: ${reportPath}`)
  return true
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  generateSummary().catch(error => {
    console.error(error instanceof Error ? error.message : 'Could not generate the E2E summary.')
    process.exitCode = 1
  })
}
