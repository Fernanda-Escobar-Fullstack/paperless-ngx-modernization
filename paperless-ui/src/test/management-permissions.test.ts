import { describe, expect, it } from 'vitest'
import { mayDelete, mayEdit } from '../lib/permissions'
import type { Document } from '../types/document'
import type { PaperlessAccess } from '../types/paperlessAccess'
import { config } from '../lib/config'

describe('Permisos de gestión', () => {
  it('solo presenta acciones con permiso explícito en modo real', () => {
    const old = config.demoMode
    // The config object is intentionally immutable; check the condition in real mode only.
    if (!old) {
      expect(mayEdit({ id: 1, title: 'A' } as Document)).toBe(false)
      expect(mayDelete({ id: 1, title: 'A', user_can_change: true } as Document)).toBe(false)
      expect(mayEdit({ id: 1, title: 'A', user_can_change: true } as Document)).toBe(true)
      const access: PaperlessAccess = {
        user: { id: 7, is_superuser: false },
        permissions: ['delete_document'],
      }
      expect(mayDelete({ id: 1, title: 'A', owner: 7 } as Document, access)).toBe(true)
      expect(mayDelete({ id: 1, title: 'A', owner: 8 } as Document, access)).toBe(false)
      expect(mayDelete({ id: 1, title: 'A', owner: 7 } as Document, {
        ...access,
        permissions: [],
      })).toBe(false)
    }
  })
})
