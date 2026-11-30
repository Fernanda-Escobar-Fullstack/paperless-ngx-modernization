import {
  httpRequestDurationSeconds,
  httpRequestsTotal,
  metricsRegistry,
} from './metrics.registry';

describe('Search Prometheus registry', () => {
  it('exports request totals and bounded duration histogram labels', async () => {
    const labels = {
      method: 'GET',
      route: '/api/v1/search/documents',
      status_code: '200',
    };
    httpRequestsTotal.inc(labels);
    httpRequestDurationSeconds.observe(labels, 0.125);

    const output = await metricsRegistry.metrics();

    expect(output).toContain('http_requests_total');
    expect(output).toContain('route="/api/v1/search/documents"');
    expect(output).toContain('http_request_duration_seconds_bucket');
    expect(output).toContain('status_code="200"');
  });
});
