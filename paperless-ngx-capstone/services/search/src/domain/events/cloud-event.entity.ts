export interface CloudEvent<T = Record<string, unknown>> {
  specversion: string;
  type: string;
  source: string;
  id: string;
  time: string;
  datacontenttype?: string;
  traceparent?: string;
  data: T;
}

export const CloudEventTypes = {
  OCR_JOB_COMPLETED: 'org.paperless-ngx.ocr.job.completed.v1',
  DOCUMENT_UPSERTED: 'org.paperless-ngx.search.document.upserted.v1',
  DOCUMENT_DELETED: 'org.paperless-ngx.search.document.deleted.v1',
  DEAD_LETTER: 'org.paperless-ngx.dead-letter.v1',
} as const;

export interface OcrJobCompletedPayload {
  job_id: string;
  document_id: number;
  status: 'SUCCESS' | 'FAILED' | string;
  archive_file_path?: string;
  extracted_text?: string;
  page_count?: number;
  processing_time_ms?: number;
  engine_metadata?: Record<string, unknown>;
  sha256_checksum?: string;
  source_version?: number;
}

export interface DocumentUpsertedPayload {
  document_id: number;
  title: string;
  content: string;
  created_at?: string;
  correspondent_id?: number | null;
  document_type_id?: number | null;
  tags?: number[];
  owner_id?: number | string | null;
  permissions?: {
    view_users?: (number | string)[];
    view_groups?: (number | string)[];
  };
  sourceVersion?: number;
  source_version?: number;
  updated_at?: string;
  metadata?: Record<string, unknown>;
}

export interface DocumentDeletedPayload {
  document_id: number;
  sourceVersion?: number;
  source_version?: number;
  deleted_at?: string;
}

export interface DeadLetterQueuePayload {
  originalEvent: unknown;
  stream: string;
  consumerGroup: string;
  errorMessage: string;
  errorStack?: string;
  failedAt: string;
  retryCount: number;
  attemptCount?: number;
  correlationId?: string;
}
