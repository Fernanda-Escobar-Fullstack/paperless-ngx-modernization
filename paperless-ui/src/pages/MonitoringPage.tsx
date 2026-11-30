import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Activity, AlertTriangle, ArrowUpRight, Cpu, Gauge, HardDrive, RefreshCw, Server, ShieldCheck } from 'lucide-react'
import { useAuth } from '../providers/AuthProvider'
import { metricValue, queryPrometheus, type MonitoringRange } from '../services/monitoring'
import { config } from '../lib/config'
import { MetricChart } from '../components/monitoring/MetricChart'
import '../styles/monitoring.css'

const servicesQuery = 'up{job=~"kong|ocr-api|ocr-acl|ocr-control|search-api|search-acl|prometheus|containers|host"}'
const requestRateQuery = 'sum(rate(kong_http_requests_total[5m]))'
const clientErrorRateQuery = 'sum(rate(kong_http_requests_total{code=~"4.."}[5m])) or vector(0)'
const serverErrorRateQuery = 'sum(rate(kong_http_requests_total{code=~"5.."}[5m])) or vector(0)'
const serverErrorPercentQuery = '100 * (sum(rate(kong_http_requests_total{code=~"5.."}[5m])) or vector(0)) / clamp_min((sum(rate(kong_http_requests_total[5m])) or vector(0)), 1e-9)'
const latencyQuery = 'histogram_quantile(0.95, sum by (le) (rate({__name__=~".*http_request_duration_seconds_bucket"}[5m])))'
const cpuQuery = 'sum(rate(container_cpu_usage_seconds_total{name=~".+"}[5m])) * 100'
const memoryQuery = 'sum(container_memory_working_set_bytes{name=~".+"}) / 1024^3'

const periods = [
  { label: '15 min', seconds: 900, step: 15 },
  { label: '1 hora', seconds: 3600, step: 60 },
  { label: '6 horas', seconds: 21_600, step: 300 },
] as const

const serviceLabels: Record<string, string> = {
  kong: 'API Gateway · Kong',
  'ocr-api': 'OCR Service',
  'ocr-acl': 'ACL · OCR',
  'ocr-control': 'OCR Control',
  'search-api': 'Search Service',
  'search-acl': 'ACL · Search',
  prometheus: 'Prometheus',
  containers: 'Contenedores · cAdvisor',
  host: 'Máquina virtual · Node Exporter',
}

function useMetric(query: string, range?: MonitoringRange) {
  return useQuery({
    queryKey: ['monitoring', query, range?.seconds],
    queryFn: () => queryPrometheus(query, range),
    refetchInterval: 30_000,
    retry: 1,
  })
}

function format(value: number | null, suffix = '', precision = 1) {
  if (value === null) return '—'
  return `${new Intl.NumberFormat('es-CO', { maximumFractionDigits: precision }).format(value)}${suffix}`
}

function MetricCard({ title, value, detail, icon: Icon, tone = 'green' }: { title: string; value: string; detail: string; icon: typeof Activity; tone?: string }) {
  return <article className={`admin-metric-card admin-tone-${tone}`}>
    <div className="admin-metric-top"><span>{title}</span><span className="admin-metric-icon"><Icon size={18}/></span></div>
    <strong>{value}</strong><small>{detail}</small>
  </article>
}

export function MonitoringPage() {
  const { canMonitor } = useAuth()
  const [periodSeconds, setPeriodSeconds] = useState<number>(3600)
  const period = periods.find(option => option.seconds === periodSeconds) ?? periods[1]
  const range = useMemo(() => ({ seconds: period.seconds, step: period.step }), [period.seconds, period.step])
  const services = useMetric(servicesQuery)
  const requestRate = useMetric(requestRateQuery, range)
  const clientErrorRate = useMetric(clientErrorRateQuery, range)
  const serverErrorRate = useMetric(serverErrorRateQuery, range)
  const serverErrorPercent = useMetric(serverErrorPercentQuery)
  const latency = useMetric(latencyQuery, range)
  const cpu = useMetric(cpuQuery, range)
  const memory = useMetric(memoryQuery, range)
  const serviceRows = useMemo(() => (services.data?.data?.result ?? []).map(sample => {
    const lastValue = sample.value ?? sample.values?.at(-1)
    const job = sample.metric.job ?? sample.metric.instance ?? 'Servicio'
    return { id: job, name: serviceLabels[job] ?? job, up: lastValue?.[1] === '1' }
  }).sort((a, b) => a.name.localeCompare(b.name, 'es')), [services.data])
  const queries = [services, requestRate, clientErrorRate, serverErrorRate, serverErrorPercent, latency, cpu, memory]
  const unavailable = queries.some(query => query.isError)
  const refreshing = queries.some(query => query.isFetching)
  const lastUpdated = Math.max(...queries.map(query => query.dataUpdatedAt), 0)
  const refresh = () => queries.forEach(query => void query.refetch())
  const p95Seconds = metricValue(latency.data)
  const memoryGb = metricValue(memory.data)

  if (!canMonitor) return <div className="page-stack"><div className="admin-access-denied" role="alert"><ShieldCheck size={21}/><div><strong>Acceso restringido</strong><p>Tu cuenta no tiene acceso al panel. Se requiere el rol <code>monitoring:read</code> para consultar las métricas.</p></div></div></div>

  return <div className="page-stack admin-dashboard">
    <header className="admin-heading">
      <div className="admin-heading-copy">
        <p className="admin-eyebrow">ADMINISTRACIÓN · OPERACIONES</p>
        <h1>Panel de administración</h1>
        <p>Salud y rendimiento de los servicios de Codeforce en un solo lugar.</p>
      </div>
      <div className="admin-heading-actions">
        <a className="button button-secondary admin-grafana-link" href={config.grafanaUrl} target="_blank" rel="noreferrer"><ArrowUpRight size={16}/>Abrir Grafana</a>
        <button className="button button-secondary" onClick={refresh} disabled={refreshing}><RefreshCw size={16} className={refreshing ? 'admin-spinning' : ''}/>Actualizar</button>
      </div>
    </header>

    <div className="admin-meta-row">
      <span className="admin-readonly"><ShieldCheck size={15}/>Monitoreo de solo lectura</span>
      <span className="admin-last-updated">{lastUpdated ? `Actualizado ${new Intl.DateTimeFormat('es-CO', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(lastUpdated)}` : 'Conectando con Prometheus…'}</span>
    </div>

    {unavailable && <div className="admin-notice" role="status"><AlertTriangle size={18}/><span>Algunas métricas no están disponibles. Verifica el rol <code>monitoring:read</code>, el estado de Prometheus y la conexión con Kong.</span></div>}

    <section className="admin-metric-grid" aria-label="Indicadores principales">
      <MetricCard title="Targets disponibles" value={serviceRows.length ? `${serviceRows.filter(service => service.up).length} / ${serviceRows.length}` : '—'} detail="Servicios y exporters monitoreados" icon={Server}/>
      <MetricCard title="Solicitudes de entrada" value={format(metricValue(requestRate.data), ' req/s', 2)} detail="Tráfico agregado recibido por Kong" icon={Activity} tone="blue"/>
      <MetricCard title="Errores HTTP 5xx" value={format(metricValue(serverErrorRate.data), ' req/s', 2)} detail="Errores de gateway o upstream" icon={AlertTriangle} tone="red"/>
      <MetricCard title="Tasa de errores 5xx" value={format(metricValue(serverErrorPercent.data), '%', 2)} detail="Sobre las solicitudes de entrada" icon={Gauge} tone="red"/>
      <MetricCard title="Latencia p95" value={format(p95Seconds === null ? null : p95Seconds * 1000, ' ms', 0)} detail="Tiempo de respuesta HTTP" icon={Gauge} tone="purple"/>
      <MetricCard title="CPU de contenedores" value={format(metricValue(cpu.data), '%', 1)} detail="Uso agregado aproximado" icon={Cpu} tone="orange"/>
      <MetricCard title="Memoria de contenedores" value={format(memoryGb, ' GiB', 2)} detail="Working set agregado" icon={HardDrive} tone="teal"/>
    </section>

    <section className="admin-section" aria-labelledby="admin-trends-title">
      <div className="admin-section-heading">
        <div><p className="admin-section-kicker">TENDENCIA</p><h2 id="admin-trends-title">Rendimiento de la plataforma</h2><p>Series históricas consultadas en Prometheus a través de Kong.</p></div>
        <div className="admin-period-picker" role="group" aria-label="Periodo de las gráficas">
          {periods.map(option => <button key={option.seconds} type="button" aria-pressed={periodSeconds === option.seconds} className={periodSeconds === option.seconds ? 'selected' : ''} onClick={() => setPeriodSeconds(option.seconds)}>{option.label}</button>)}
        </div>
      </div>
      <div className="admin-chart-grid">
        <MetricChart title="Tráfico HTTP" description="Solicitudes por segundo · media móvil de 5 minutos" result={requestRate.data} loading={requestRate.isLoading} error={requestRate.isError} color="#20745b" suffix=" req/s" precision={2}/>
        <MetricChart title="Respuestas HTTP 4xx" description="Respuestas de cliente · media móvil de 5 minutos" result={clientErrorRate.data} loading={clientErrorRate.isLoading} error={clientErrorRate.isError} color="#c27b22" suffix=" req/s" precision={2}/>
        <MetricChart title="Errores HTTP 5xx" description="Errores de gateway o upstream · media móvil de 5 minutos" result={serverErrorRate.data} loading={serverErrorRate.isLoading} error={serverErrorRate.isError} color="#bd3440" suffix=" req/s" precision={2}/>
        <MetricChart title="Latencia p95" description="Percentil 95 del tiempo de respuesta HTTP" result={latency.data} loading={latency.isLoading} error={latency.isError} color="#7853ba" suffix=" ms" precision={1} valueMultiplier={1000}/>
        <MetricChart title="CPU de contenedores" description="Consumo agregado de los contenedores monitoreados" result={cpu.data} loading={cpu.isLoading} error={cpu.isError} color="#c27b22" suffix="%" precision={1}/>
        <MetricChart title="Memoria de contenedores" description="Working set agregado de los contenedores" result={memory.data} loading={memory.isLoading} error={memory.isError} color="#21897f" suffix=" GiB" precision={2}/>
      </div>
    </section>

    <section className="admin-service-panel" aria-labelledby="admin-services-title">
      <div className="admin-service-heading"><div><p className="admin-section-kicker">DISPONIBILIDAD</p><h2 id="admin-services-title">Servicios y componentes</h2><p>Estado de los últimos scrapes de Prometheus.</p></div><span className="admin-live-pill"><i/>EN VIVO · 30 S</span></div>
      {services.isLoading ? <div className="admin-empty">Consultando targets…</div> : serviceRows.length === 0 ? <div className="admin-empty">Prometheus todavía no reporta targets para mostrar.</div> : <div className="admin-service-grid">
        {serviceRows.map(service => <article className="admin-service-item" key={service.id}><span className={`admin-service-dot ${service.up ? 'up' : 'down'}`}/><div className="admin-service-name"><strong>{service.name}</strong><small>{service.id}</small></div><span className={service.up ? 'admin-status-up' : 'admin-status-down'}>{service.up ? 'Disponible' : 'Sin respuesta'}</span></article>)}
      </div>}
    </section>

    <p className="admin-footnote">El panel muestra métricas técnicas agregadas. La consulta de documentos y los permisos sobre ellos siguen bajo el control de Paperless.</p>
  </div>
}
