import { config } from '../lib/config'
import type { PaperlessAccess } from '../types/paperlessAccess'
import { apiFetch } from './http'

export function getPaperlessAccess(): Promise<PaperlessAccess> {
  return apiFetch(`${config.paperlessApi}/ui_settings/`)
}
