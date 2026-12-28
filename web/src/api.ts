export interface DocMeta {
  id: string;
  title: string;
  doc_type: 'md' | 'txt' | 'docx' | 'pdf';
  r2_key?: string | null;
  space_id?: string | null;
  content?: string;
  version: number;
  created_at: number;
  updated_at: number;
  read_token?: string;
  edit_token?: string;
  expires_at?: number | null;
  revoked?: number;
  has_password?: number;
}

export type ShareAction = 'reset' | 'revoke' | 'unrevoke' | 'expire' | 'password';

export interface ShareInfo {
  id: string;
  doc_id: string;
  read_token: string;
  edit_token: string;
  expires_at: number | null;
  revoked: number;
  password_hash: string | null;
  created_at: number;
}

export interface Space {
  id: string;
  name: string;
  doc_count: number;
  created_at: number;
  updated_at: number;
}

export type ShareMode = 'view' | 'edit';

/** 保存冲突（409）：服务端返回的当前版本与内容 */
export class ConflictError extends Error {
  constructor(
    public readonly version: number,
    public readonly content: string,
  ) {
    super('conflict');
    this.name = 'ConflictError';
  }
}

const SECRET_KEY = 'edgepad.adminSecret';

export function getAdminSecret(): string {
  return localStorage.getItem(SECRET_KEY) ?? '';
}

export function setAdminSecret(secret: string): void {
  localStorage.setItem(SECRET_KEY, secret);
}

async function parseError(res: Response): Promise<never> {
  let message = `HTTP ${res.status}`;
  try {
    const body = (await res.json()) as { error?: string };
    if (body.error) message = body.error;
  } catch {
    // 非 JSON 响应，保留 HTTP 状态码
  }
  throw new Error(message);
}

async function adminFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set('Authorization', `Bearer ${getAdminSecret()}`);
  const res = await fetch(path, { ...init, headers });
  if (!res.ok) await parseError(res);
  return (await res.json()) as T;
}

export const adminApi = {
  listDocs(type?: string, spaceId?: string): Promise<{ docs: DocMeta[] }> {
    const params = new URLSearchParams();
    if (type) params.set('type', type);
    if (spaceId) params.set('space_id', spaceId);
    const query = params.toString();
    return adminFetch(`/api/docs${query ? `?${query}` : ''}`);
  },
  createDoc(title: string, docType: 'md' | 'txt', spaceId?: string | null): Promise<{ doc: DocMeta }> {
    return adminFetch('/api/docs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, doc_type: docType, space_id: spaceId ?? null }),
    });
  },
  renameDoc(id: string, title: string): Promise<{ ok: true }> {
    return adminFetch(`/api/docs/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title }),
    });
  },
  moveDoc(id: string, spaceId: string | null): Promise<{ ok: true }> {
    return adminFetch(`/api/docs/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ space_id: spaceId }),
    });
  },
  deleteDoc(id: string, hard = false): Promise<{ ok: true }> {
    return adminFetch(`/api/docs/${id}${hard ? '?hard=1' : ''}`, { method: 'DELETE' });
  },
  uploadFile(file: File, spaceId?: string | null): Promise<{ doc: DocMeta }> {
    const form = new FormData();
    form.append('file', file);
    if (spaceId) form.append('space_id', spaceId);
    return adminFetch('/api/docs/upload', { method: 'POST', body: form });
  },
  uploadImage(file: File, docId: string): Promise<{ url: string }> {
    const form = new FormData();
    form.append('file', file);
    form.append('doc_id', docId);
    return adminFetch('/api/images', { method: 'POST', body: form });
  },
  listSpaces(): Promise<{ spaces: Space[] }> {
    return adminFetch('/api/spaces');
  },
  createSpace(name: string): Promise<{ space: Space }> {
    return adminFetch('/api/spaces', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
  },
  renameSpace(id: string, name: string): Promise<{ ok: true }> {
    return adminFetch(`/api/spaces/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
  },
  deleteSpace(id: string): Promise<{ ok: true }> {
    return adminFetch(`/api/spaces/${id}`, { method: 'DELETE' });
  },
  shareReset(
    docId: string,
    action: ShareAction,
    opts: { expiresAt?: number | null; password?: string | null } = {},
  ): Promise<{ share: ShareInfo }> {
    return adminFetch(`/api/docs/${docId}/share/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, expires_at: opts.expiresAt ?? null, password: opts.password ?? null }),
    });
  },
};

export interface PublicDoc {
  doc: DocMeta;
  mode: ShareMode;
}

export const publicApi = {
  async fetchDoc(id: string, token: string): Promise<PublicDoc> {
    const res = await fetch(`/api/public/docs/${id}?token=${encodeURIComponent(token)}`);
    if (!res.ok) await parseError(res);
    return (await res.json()) as PublicDoc;
  },
  async saveDoc(id: string, token: string, content: string, version: number): Promise<number> {
    const res = await fetch(`/api/public/docs/${id}?token=${encodeURIComponent(token)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, version }),
    });
    if (res.status === 409) {
      const body = (await res.json()) as { version: number; content: string };
      throw new ConflictError(body.version, body.content);
    }
    if (!res.ok) await parseError(res);
    const body = (await res.json()) as { version: number };
    return body.version;
  },
};
