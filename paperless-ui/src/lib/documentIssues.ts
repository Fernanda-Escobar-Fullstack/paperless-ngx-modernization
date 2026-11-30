/** Safe client-facing messages. Never display raw exceptions, tracebacks or internal URLs. */
export interface TaskFailureDetails {
  status?: string
  result_data?: unknown
  result?: unknown
  error?: unknown
  error_code?: unknown
  error_message?: unknown
  failure?: unknown
  message?: unknown
  detail?: unknown
}

const DEFAULT_PROCESSING_ERROR = 'No pudimos preparar este documento. Comprueba que el archivo se abra correctamente y vuelve a intentarlo.'

/** Only inspect error fields. Document content or filenames must not influence error classification. */
function collectErrors(value: unknown, depth = 0): string[] {
  if (depth > 5 || value == null) return []
  if (typeof value === 'string') {
    if (value.length > 6000) return [value.slice(0, 6000)]
    // The task API can return error details serialized as a JSON string.
    const trimmed = value.trim()
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try { return collectErrors(JSON.parse(trimmed) as unknown, depth + 1) }
      catch { /* Treat non-JSON error text as text. */ }
    }
    return [value]
  }
  if (typeof value !== 'object') return []
  if (Array.isArray(value)) return value.slice(0, 12).flatMap(item => collectErrors(item, depth + 1))
  const record = value as Record<string, unknown>
  return [
    'code', 'error_code', 'errorCode', 'error_message', 'error_reason',
    'error', 'message', 'detail', 'reason', 'failure', 'result', 'result_data',
    'exception', 'description', 'error_details',
  ].flatMap(key => collectErrors(record[key], depth + 1))
}

/** Translate verified API error details, NOT Docker logs. Unknown reasons remain neutral. */
export function documentFailureMessage(task: TaskFailureDetails): string {
  const details = [task.error_code, task.error_message, task.error, task.failure, task.message, task.detail, task.result_data, task.result]
    .flatMap(value => collectErrors(value)).join(' ')

  if (/OCR_ENCRYPTED_DOCUMENT|PDF_PASSWORD_PROTECTED|PASSWORD_PROTECTED|ENCRYPTED_DOCUMENT|password(?:[\s_-]?protected|[\s_-]?required)?|passphrase|contrase(?:ñ|n)a|(?:pdf|document|file).{0,35}encrypt|encrypt.{0,35}(?:pdf|document|file)|protected pdf/i.test(details)) {
    return 'Este documento está protegido con contraseña. Desbloquéalo y vuelve a subirlo.'
  }
  if (/OCR_UNREADABLE_DOCUMENT|CORRUPT(?:ED)?[_\s-]?(?:DOCUMENT|PDF|FILE)?|damaged|malformed|broken pdf|invalid pdf|pdf.{0,20}invalid|archivo dañado|archivo corrupto/i.test(details)) {
    return 'No pudimos leer el archivo. Es posible que esté dañado o no sea válido. Comprueba que se abra correctamente.'
  }
  if (/UNSUPPORTED[_\s-]?(?:FILE|FORMAT|MEDIA)|unsupported|not supported|unrecognized format|invalid file type|formato no admitido/i.test(details)) {
    return 'No podemos leer este formato de archivo. Convierte el documento a PDF o imagen y vuelve a intentarlo.'
  }
  if (/OCR_TIMEOUT|timed?\s*out|timeout|time limit exceeded|tiempo de espera/i.test(details)) {
    return 'El documento tardó demasiado en procesarse. Inténtalo nuevamente.'
  }
  if (task.status?.toLowerCase() === 'revoked') {
    return 'La preparación de este documento se interrumpió. Vuelve a subirlo.'
  }
  return DEFAULT_PROCESSING_ERROR
}

export function uploadRequestFailureMessage(status: number, responseBody?: unknown): string {
  // A specific, recognized backend error is more useful than a generic HTTP status.
  const detected = documentFailureMessage({ result_data: responseBody })
  if (detected !== DEFAULT_PROCESSING_ERROR) return detected
  if (status === 413) return 'El archivo supera el tamaño permitido. Prueba con uno más pequeño.'
  if (status === 401 || status === 403) return 'No tienes permiso para subir este archivo. Vuelve a iniciar sesión si es necesario.'
  if (status === 415) return 'El formato del archivo no es compatible. Prueba con PDF o una imagen.'
  return 'No se pudo subir el archivo. Comprueba el formato e inténtalo de nuevo.'
}
