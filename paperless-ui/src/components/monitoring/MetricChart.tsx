import type { PrometheusResult } from '../../services/monitoring'

type MetricChartProps = {
  title: string
  description: string
  result?: PrometheusResult
  loading: boolean
  error: boolean
  color: string
  suffix: string
  precision?: number
  valueMultiplier?: number
}

const width = 760
const height = 232
const padding = { top: 18, right: 18, bottom: 36, left: 58 }

function numberLabel(value: number, precision: number) {
  return new Intl.NumberFormat('es-CO', { maximumFractionDigits: precision }).format(value)
}

function timeLabel(timestamp: number) {
  return new Intl.DateTimeFormat('es-CO', { hour: '2-digit', minute: '2-digit' }).format(new Date(timestamp * 1000))
}

export function MetricChart({ title, description, result, loading, error, color, suffix, precision = 1, valueMultiplier = 1 }: MetricChartProps) {
  const series = result?.data?.result.flatMap(sample => {
    const samples = sample.values ?? (sample.value ? [sample.value] : [])
    return samples.map(([timestamp, rawValue]) => ({ timestamp, value: Number(rawValue) * valueMultiplier }))
  }).filter(point => Number.isFinite(point.value)) ?? []
  const plotWidth = width - padding.left - padding.right
  const plotHeight = height - padding.top - padding.bottom
  const maximum = Math.max(0, ...series.map(point => point.value))
  const minimum = Math.min(0, ...series.map(point => point.value))
  const span = maximum - minimum || 1
  const pointAt = (index: number, value: number) => ({
    x: padding.left + (series.length < 2 ? plotWidth : (index / (series.length - 1)) * plotWidth),
    y: padding.top + ((maximum - value) / span) * plotHeight,
  })
  const points = series.map((point, index) => ({ ...point, ...pointAt(index, point.value) }))
  const linePoints = points.map(point => `${point.x},${point.y}`).join(' ')
  const baseline = padding.top + plotHeight
  const areaPoints = points.length > 1
    ? `${points[0].x},${baseline} ${linePoints} ${points[points.length - 1].x},${baseline}`
    : ''
  const latest = points.at(-1)
  const display = (value: number) => `${numberLabel(value, precision)}${suffix}`
  const gradientId = `metric-gradient-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`

  return <section className="admin-chart-card" aria-busy={loading}>
    <div className="admin-chart-heading">
      <div><h2>{title}</h2><p>{description}</p></div>
      {latest && <strong className="admin-chart-current">{display(latest.value)}</strong>}
    </div>
    {error ? <div className="admin-chart-empty" role="status">No se pudo consultar esta métrica.</div>
      : loading && points.length === 0 ? <div className="admin-chart-empty">Cargando historial…</div>
        : points.length === 0 ? <div className="admin-chart-empty">Todavía no hay datos para el periodo seleccionado.</div>
          : <div className="admin-chart-plot">
            <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={`${title}: ${points.length} muestras en el periodo seleccionado`}>
              <defs><linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity=".2"/><stop offset="100%" stopColor={color} stopOpacity="0"/></linearGradient></defs>
              {[0, 0.5, 1].map(fraction => {
                const y = padding.top + fraction * plotHeight
                const value = maximum - fraction * span
                return <g key={fraction}>
                  <line x1={padding.left} x2={width - padding.right} y1={y} y2={y} className="admin-chart-gridline"/>
                  <text x={padding.left - 10} y={y + 4} textAnchor="end" className="admin-chart-axis-label">{numberLabel(value, precision)}</text>
                </g>
              })}
              {areaPoints && <polygon points={areaPoints} fill={`url(#${gradientId})`}/>}
              <polyline points={linePoints} fill="none" stroke={color} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>
              {points.map(point => <circle key={point.timestamp} cx={point.x} cy={point.y} r="3" fill={color} className="admin-chart-point"><title>{`${timeLabel(point.timestamp)} · ${display(point.value)}`}</title></circle>)}
              <text x={padding.left} y={height - 9} className="admin-chart-axis-label">{points[0] ? timeLabel(points[0].timestamp) : ''}</text>
              <text x={width - padding.right} y={height - 9} textAnchor="end" className="admin-chart-axis-label">{latest ? timeLabel(latest.timestamp) : ''}</text>
            </svg>
          </div>}
  </section>
}
