export type PaperlessTask = {
  id: number
  task_id: string
  task_type: string
  task_type_display?: string
  trigger_source?: string
  trigger_source_display?: string
  status: string
  status_display?: string
  date_created: string
  date_started?: string | null
  date_done?: string | null
  duration_seconds?: number | null
  wait_time_seconds?: number | null
  related_document_ids: number[]
  acknowledged?: boolean
}

export type TaskFilter = 'all' | 'active' | 'failed'

export function taskState(status: string): 'active' | 'completed' | 'failed' {
  const normalized = status.toLocaleLowerCase()
  if (['pending', 'started', 'queued', 'processing', 'retry'].includes(normalized)) return 'active'
  if (['failure', 'failed', 'revoked', 'cancelled'].includes(normalized)) return 'failed'
  return 'completed'
}
