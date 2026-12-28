-- 库（知识库/文件夹）：平铺一层分组，文档可不属于任何库（space_id 为 NULL 即未分组）

CREATE TABLE IF NOT EXISTS spaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

ALTER TABLE documents ADD COLUMN space_id TEXT REFERENCES spaces (id);
CREATE INDEX IF NOT EXISTS idx_documents_space ON documents (space_id, is_deleted);
