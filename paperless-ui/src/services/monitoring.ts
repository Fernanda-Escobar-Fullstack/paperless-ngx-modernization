import { config } from '../lib/config'
import { apiFetch } from './http'

export type PrometheusSample = {
  metric: Record<string, string>
  value?: [number, string]
  values?: Array<[number, string]>
}

export type PrometheusResult = {
  status: 'success' | 'error'
  data?: { resultType: 'vector' | 'matrix'; result: PrometheusSample[] }
  error?: string
}

export type MonitoringRange = {
  seconds: number
  step: number
}

export async function queryPrometheus(query: string, range?: MonitoringRange): Promise<PrometheusResult> {
  const params = new URLSearchParams({ query })
  let endpoint = 'query'
  if (range) {
    endpoint = 'query_range'
    const end = Date.now() / 1000
    params.set('start', String(Math.floor(end - range.seconds)))
    params.set('end', String(Math.floor(end)))
    params.set('step', String(range.step))
  }
  const result = await apiFetch<PrometheusResult>(`${config.monitoringApi}/api/v1/${endpoint}?${params}`)
  if (result.status !== 'success') throw new Error('Prometheus no pudo completar la consulta.')
  return result
}

export function metricValue(result: PrometheusResult | undefined, matcher: (labels: Record<string, string>) => boolean = () => true): number | null {
  const row = result?.data?.result.find(item => matcher(item.metric))
  if (!row) return null
  const sample = row.value ?? row.values?.at(-1)
  if (!sample) return null
  const value = Number(sample[1])
  return Number.isFinite(value) ? value : null
}
