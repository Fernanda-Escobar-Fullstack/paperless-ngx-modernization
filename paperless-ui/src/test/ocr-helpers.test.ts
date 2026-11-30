import { describe, expect, it } from 'vitest'
import { isOcrActive } from '../types/ocr'

describe('Estado OCR', () => {
  it('consulta automáticamente solo estados activos', () => {
    expect(isOcrActive('queued')).toBe(true)
    expect(isOcrActive('processing')).toBe(true)
    expect(isOcrActive('succeeded')).toBe(false)
    expect(isOcrActive('failed')).toBe(false)
    expect(isOcrActive('cancelled')).toBe(false)
  })
})
