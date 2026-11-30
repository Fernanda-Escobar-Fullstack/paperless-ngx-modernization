import { describe, expect, it } from 'vitest'
import { formatDate } from '../lib/utils'

describe('Fechas de documentos', () => {
  it('muestra una fecha ISO de calendario de forma legible', () => {
    expect(formatDate('2026-10-26')).toContain('2026')
  })
  it('muestra un guion cuando no hay fecha', () => {
    expect(formatDate(null)).toBe('—')
  })
})
