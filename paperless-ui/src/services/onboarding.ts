import { config } from '../lib/config'
import { apiFetch } from './http'

type ProvisioningResponse = { status: 'ready' }

/** Ensures the authenticated Keycloak identity has its Paperless account. */
export async function provisionPaperlessAccount(): Promise<void> {
  const result = await apiFetch<ProvisioningResponse>(
    `${config.paperlessApi}/onboarding/provision`,
    { method: 'POST' },
  )

  if (result.status !== 'ready') {
    throw new Error('Paperless no confirmó el aprovisionamiento de la cuenta.')
  }
}
