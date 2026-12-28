import type { ShareRow } from './types';

export function newId(): string {
  return crypto.randomUUID();
}

export function newToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export type TokenMode = 'view' | 'edit';

export interface TokenCheck {
  mode: TokenMode;
  share: ShareRow;
}

/**
 * 校验分享 token：匹配 read/edit、未吊销、未过期。
 * 返回 null 表示无效（调用方返回 403）。
 */
export async function checkShareToken(
  db: D1Database,
  docId: string,
  token: string,
): Promise<TokenCheck | null> {
  if (!token) return null;
  const share = await db
    .prepare('SELECT * FROM shares WHERE doc_id = ? AND (read_token = ? OR edit_token = ?)')
    .bind(docId, token, token)
    .first<ShareRow>();
  if (!share || share.revoked === 1) return null;
  if (share.expires_at !== null && share.expires_at <= Date.now()) return null;
  return { mode: share.read_token === token ? 'view' : 'edit', share };
}

/** 管理端鉴权：Authorization: Bearer <ADMIN_SECRET> */
export function isAdmin(request: Request, adminSecret: string): boolean {
  const header = request.headers.get('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  return adminSecret.length > 0 && token === adminSecret;
}
