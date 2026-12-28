-- EdgePad M1: documents + shares（snapshots 表在 P1 引入）

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('md', 'txt', 'docx', 'pdf')),
  content TEXT NOT NULL DEFAULT '',
  r2_key TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_documents_type ON documents (doc_type, is_deleted);

CREATE TABLE IF NOT EXISTS shares (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL REFERENCES documents (id),
  read_token TEXT NOT NULL UNIQUE,
  edit_token TEXT NOT NULL UNIQUE,
  expires_at INTEGER,               -- 过期时间戳（毫秒），NULL = 永久
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shares_doc ON shares (doc_id);
