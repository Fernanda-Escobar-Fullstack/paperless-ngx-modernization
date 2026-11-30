import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...values: ClassValue[]) {
  return twMerge(clsx(values))
}

export function formatDate(value?: string | null) {
  if (!value) return '—'
  // Las fechas YYYY-MM-DD no deben desplazarse al día anterior por la zona horaria.
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00` : value)
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat('es', { day: '2-digit', month: 'short', year: 'numeric' }).format(date)
}

export function readableError(error: unknown) {
  return error instanceof Error ? error.message : 'Ocurrió un error inesperado.'
}
