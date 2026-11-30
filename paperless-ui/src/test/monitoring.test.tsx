import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MonitoringPage } from '../pages/MonitoringPage'
import { queryPrometheus } from '../services/monitoring'

const authState = vi.hoisted(() => ({ canMonitor: true }))

vi.mock('../services/monitoring', () => ({
  queryPrometheus: vi.fn(),
  metricValue: (result: { data?: { result: Array<{ metric: Record<string, string>; value: [number, string] }> } } | undefined) => {
    const value = result?.data?.result[0]?.value[1]
    return value === undefined ? null : Number(value)
  },
}))
vi.mock('../providers/AuthProvider', () => ({
  useAuth: () => authState,
}))

const response = (results: Array<{ metric: Record<string, string>; value: [number, string] }>) => ({
  status: 'success' as const,
  data: { resultType: 'vector' as const, result: results },
})

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}><MonitoringPage/></QueryClientProvider>)
}

describe('MonitoringPage', () => {
  beforeEach(() => {
    authState.canMonitor = true
    vi.mocked(queryPrometheus).mockImplementation(async query => {
      if (query.startsWith('up{')) return response([
        { metric: { job: 'ocr-api' }, value: [1, '1'] },
        { metric: { job: 'search-api' }, value: [1, '0'] },
      ])
      if (query.includes('http_requests')) return response([{ metric: {}, value: [1, '3.4'] }])
      if (query.startsWith('histogram_quantile')) return response([{ metric: {}, value: [1, '0.25'] }])
      if (query.includes('container_cpu_usage')) return response([{ metric: {}, value: [1, '42'] }])
      return response([{ metric: {}, value: [1, '1073741824'] }])
    })
  })

  it('renders telemetry cards and service availability', async () => {
    renderPage()
    expect(await screen.findByText('1 / 2')).toBeInTheDocument()
    expect(screen.getByText('ocr-api')).toBeInTheDocument()
    expect(screen.getByText('search-api')).toBeInTheDocument()
    expect(screen.getByText('Disponible')).toBeInTheDocument()
    expect(screen.getByText('Sin respuesta')).toBeInTheDocument()
    const requestMetric = screen.getByText('Solicitudes de entrada').closest('.admin-metric-card')
    expect(requestMetric).not.toBeNull()
    await waitFor(() => expect(within(requestMetric as HTMLElement).getByText('3,4 req/s')).toBeInTheDocument())
  })

  it('shows a useful message when monitoring access is missing', () => {
    authState.canMonitor = false
    renderPage()
    expect(screen.getByRole('alert')).toHaveTextContent('no tiene acceso')
    authState.canMonitor = true
  })
})
