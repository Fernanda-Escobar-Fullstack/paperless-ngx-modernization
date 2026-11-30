import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Activity, AlertTriangle, CheckCircle2, Clock3, FileText, RefreshCw } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Card } from '../components/ui/Card'
import { EmptyState, ErrorState, LoadingState } from '../components/ui/StateView'
import { Button } from '../components/ui/Button'
import { formatDate } from '../lib/utils'
import { listRecentPaperlessTasks } from '../services/tasks'
import { taskState, type PaperlessTask, type TaskFilter } from '../types/task'

const filterOptions: { value: TaskFilter; label: string }[] = [
  { value: 'all', label: 'Todas' },
  { value: 'active', label: 'En curso' },
  { value: 'failed', label: 'Con error' },
]

function TaskRow({ task }: { task: PaperlessTask }) {
  const state = taskState(task.status)
  const Icon = state === 'active' ? Clock3 : state === 'failed' ? AlertTriangle : CheckCircle2
  const stateLabel = task.status_display || task.status
  const documentId = task.related_document_ids[0]
  return <li className="paperless-task-row">
    <span className={`task-state-icon task-state-${state}`}><Icon size={17}/></span>
    <span className="paperless-task-main">
      <strong>{task.task_type_display || task.task_type}</strong>
      <small>{task.trigger_source_display || task.trigger_source || 'Tarea Paperless'} · {formatDate(task.date_created)}</small>
    </span>
    <span className={`task-status task-status-${state}`}>{stateLabel}</span>
    {documentId ? <Link to={`/documentos/${documentId}`} className="task-document-link"><FileText size={15}/> Doc. {documentId}</Link> : <span className="task-document-link task-document-empty">—</span>}
  </li>
}

export function TasksPage() {
  const [filter, setFilter] = useState<TaskFilter>('all')
  const query = useQuery({ queryKey: ['paperless-tasks', 1, 30], queryFn: () => listRecentPaperlessTasks(1, 30) })
  const visibleTasks = useMemo(() => (query.data?.results ?? []).filter(task => {
    if (filter === 'all') return true
    return taskState(task.status) === filter
  }), [filter, query.data?.results])

  return <div className="page-stack">
    <div className="page-header">
      <div><span className="eyebrow"><Activity size={15}/> PAPERLESS · MONOLITO</span><h1>Actividad de procesamiento</h1><p>Consulta el estado de las tareas que ejecuta Paperless al recibir y organizar documentos.</p></div>
      <Button variant="secondary" onClick={() => void query.refetch()} disabled={query.isFetching}><RefreshCw size={16}/>Actualizar</Button>
    </div>
    <Card className="tasks-panel">
      <div className="card-header tasks-header">
        <div><h2>Tareas recientes</h2><p>{query.data ? `${query.data.count.toLocaleString('es')} tareas disponibles · mostrando las más recientes` : 'Historial de tareas de Paperless'}</p></div>
        <div className="task-filters" aria-label="Filtrar tareas">
          {filterOptions.map(option => <button type="button" key={option.value} aria-pressed={filter === option.value} className={`task-filter${filter === option.value ? ' task-filter-active' : ''}`} onClick={() => setFilter(option.value)}>{option.label}</button>)}
        </div>
      </div>
      {query.isPending ? <LoadingState label="Cargando actividad de Paperless..."/>
        : query.isError ? <ErrorState message="No pudimos consultar las tareas del monolito. Paperless verifica los permisos de la cuenta." onRetry={() => void query.refetch()}/>
          : visibleTasks.length === 0 ? <EmptyState title={filter === 'all' ? 'No hay tareas recientes' : 'No hay tareas para este filtro'} detail={filter === 'all' ? 'Las próximas tareas de recepción y procesamiento aparecerán aquí.' : 'Prueba con otro estado para ver más resultados.'}/>
            : <ul className="paperless-task-list">{visibleTasks.map(task => <TaskRow key={task.task_id} task={task}/>)}</ul>}
      <p className="tasks-note">Esta pantalla muestra tareas del monolito. Los trabajos del microservicio OCR se consultan en la sección OCR.</p>
    </Card>
  </div>
}
