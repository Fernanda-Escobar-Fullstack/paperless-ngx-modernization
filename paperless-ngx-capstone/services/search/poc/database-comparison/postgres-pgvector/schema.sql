CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS poc_documents (
  document_id bigint PRIMARY KEY,
  title text NOT NULL,
  content text NOT NULL,
  document_type_id integer NOT NULL,
  tag_ids integer[] NOT NULL,
  created date NOT NULL,
  source_version integer NOT NULL CHECK (source_version >= 1),
  search_text tsvector GENERATED ALWAYS AS (
    to_tsvector('english', title || ' ' || content)
  ) STORED
);
CREATE INDEX IF NOT EXISTS poc_documents_fts ON poc_documents USING gin (search_text);
CREATE INDEX IF NOT EXISTS poc_documents_type ON poc_documents (document_type_id);
CREATE INDEX IF NOT EXISTS poc_documents_tags ON poc_documents USING gin (tag_ids);
CREATE INDEX IF NOT EXISTS poc_documents_created ON poc_documents (created);

-- The extension is installed for evaluation. No embeddings or vector index are
-- added: the approved experiment covers lexical search and basic filters only.
