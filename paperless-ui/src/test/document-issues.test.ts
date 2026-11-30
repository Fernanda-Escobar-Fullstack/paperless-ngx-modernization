import { describe, it, expect } from 'vitest'
import { documentFailureMessage, uploadRequestFailureMessage } from '../lib/documentIssues'

describe('Mensajes de error para clientes', () => {
  it('traduce exactamente el error de PDF protegido registrado por el OCR', () => {
    expect(documentFailureMessage({ status: 'FAILURE', result_data: { failure: { code: 'OCR_ENCRYPTED_DOCUMENT', message: 'The document is password protected.' } } }))
      .toContain('protegido con contraseña')
  })
  it('admite detalles serializados por la API', () => {
    expect(documentFailureMessage({ error: '{"error_code":"OCR_ENCRYPTED_DOCUMENT"}' })).toContain('contraseña')
  })
  it('no inventa un diagnóstico si solo hay fallo genérico', () => {
    expect(documentFailureMessage({ status: 'FAILURE', error: 'unexpected exception' })).not.toContain('contraseña')
  })
  it('muestra mensajes distintos para otras fallas', () => {
    expect(documentFailureMessage({ error_code: 'OCR_UNREADABLE_DOCUMENT' })).toContain('leer el archivo')
    expect(documentFailureMessage({ error_code: 'OCR_TIMEOUT' })).toContain('tardó demasiado')
    expect(uploadRequestFailureMessage(413)).toContain('tamaño permitido')
  })
  it('no clasifica contenido del documento como mensaje de error', () => {
    expect(documentFailureMessage({ status: 'failure', result_data: { document_text: 'password protected' } })).not.toContain('contraseña')
  })
})
