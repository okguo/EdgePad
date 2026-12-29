export interface Env {
  DB: D1Database;
  BUCKET: R2Bucket;
  /** 未配置时回落到 DEFAULT_ADMIN_SECRET */
  ADMIN_SECRET?: string;
  ASSETS: Fetcher;
  /** Cloudflare 官方用量统计（未配置则 /api/stats 返回 configured=false） */
  CF_API_TOKEN?: string;
  CF_ACCOUNT_ID?: string;
}

export interface DocumentRow {
  id: string;
  title: string;
  doc_type: 'md' | 'txt' | 'docx' | 'pdf';
  content: string;
  r2_key: string | null;
  space_id: string | null;
  version: number;
  is_deleted: number;
  created_at: number;
  updated_at: number;
}

export interface SpaceRow {
  id: string;
  name: string;
  created_at: number;
  updated_at: number;
}

export interface ShareRow {
  id: string;
  doc_id: string;
  read_token: string;
  edit_token: string;
  expires_at: number | null;
  revoked: number;
  password_hash: string | null;
  read_can_edit: number;
  edit_can_edit: number;
  created_at: number;
}

export const MAX_FILE_SIZE = 20 * 1024 * 1024; // .docx/.pdf 单次上传上限
export const MAX_IMAGE_SIZE = 5 * 1024 * 1024; // 图片上限

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const PDF_MIME = 'application/pdf';
