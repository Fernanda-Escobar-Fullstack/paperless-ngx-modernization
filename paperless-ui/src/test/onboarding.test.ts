import { beforeEach, describe, expect, it, vi } from 'vitest'

const { apiFetch } = vi.hoisted(() => ({ apiFetch: vi.fn() }))
vi.mock('../services/http', () => ({ apiFetch }))

import { provisionPaperlessAccount } from '../services/onboarding'

describe('Paperless onboarding', () => {
  beforeEach(() => apiFetch.mockReset())

  it('requests idempotent account provisioning through Kong', async () => {
    apiFetch.mockResolvedValue({ status: 'ready' })

    await expect(provisionPaperlessAccount()).resolves.toBeUndefined()

    expect(apiFetch).toHaveBeenCalledWith(
      'http://localhost:8085/api/onboarding/provision',
      { method: 'POST' },
    )
  })

  it('rejects a response that does not confirm provisioning', async () => {
    apiFetch.mockResolvedValue({ status: 'pending' })

    await expect(provisionPaperlessAccount()).rejects.toThrow(
      'Paperless no confirmó el aprovisionamiento de la cuenta.',
    )
  })
})
