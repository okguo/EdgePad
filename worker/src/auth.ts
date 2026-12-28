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

export type ShareCheckResult =
  | { ok: true; mode: TokenMode; share: ShareRow }
  | { ok: false; reason: 'forbidden' | 'password_required' | 'invalid_password' };

/** 访问密码哈希（SHA-256）。2-4 位数字组合空间有限，哈希仅为不落明文。 */
export async function hashPassword(password: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(password));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * 校验分享 token：匹配 read/edit、未吊销、未过期；
 * 若文档设有访问密码（password_hash），还要求 password 参数正确。
 */
export async function checkShareToken(
  db: D1Database,
  docId: string,
  token: string,
  password?: string,
): Promise<ShareCheckResult> {
  const forbidden = { ok: false as const, reason: 'forbidden' as const };
  if (!token) return forbidden;
  const share = await db
    .prepare('SELECT * FROM shares WHERE doc_id = ? AND (read_token = ? OR edit_token = ?)')
    .bind(docId, token, token)
    .first<ShareRow>();
  if (!share || share.revoked === 1) return forbidden;
  if (share.expires_at !== null && share.expires_at <= Date.now()) return forbidden;
  if (share.password_hash) {
    if (!password) return { ok: false, reason: 'password_required' };
    if ((await hashPassword(password)) !== share.password_hash) {
      // 防爆破护栏：错误密码引入固定延迟
      await new Promise((resolve) => setTimeout(resolve, 500));
      return { ok: false, reason: 'invalid_password' };
    }
  }
  // 权限由所匹配 token 的 can_edit 标志决定（管理员可切换已发出链接的权限）
  const canEdit =
    share.read_token === token ? share.read_can_edit === 1 : share.edit_can_edit === 1;
  return { ok: true, mode: canEdit ? 'edit' : 'view', share };
}

/** 未配置 ADMIN_SECRET 环境变量时的默认管理密钥（可被 wrangler secret / .dev.vars 覆盖） */
export const DEFAULT_ADMIN_SECRET = '122333';

/** 管理端鉴权：Authorization: Bearer <ADMIN_SECRET> */
export function isAdmin(request: Request, adminSecret: string | undefined): boolean {
  const secret = adminSecret && adminSecret.length > 0 ? adminSecret : DEFAULT_ADMIN_SECRET;
  const header = request.headers.get('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  return token === secret;
}
