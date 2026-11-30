import { config } from '../lib/config'
import type { Paginated } from '../types/document'
import type { PaperlessTask } from '../types/task'
import { apiFetch } from './http'

export async function listRecentPaperlessTasks(page = 1, pageSize = 30): Promise<Paginated<PaperlessTask>> {
  if (config.demoMode) return { count: 0, next: null, previous: null, results: [] }
  const params = new URLSearchParams({ page: String(page), page_size: String(pageSize), ordering: '-date_created' })
  return apiFetch(`${config.paperlessApi}/tasks/?${params}`)
}
