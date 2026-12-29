import { Hono } from 'hono';
import type { Context, Next } from 'hono';
import type { DocumentRow, Env, ShareRow } from './types';
import { DOCX_MIME, MAX_FILE_SIZE, MAX_IMAGE_SIZE, PDF_MIME } from './types';
import { checkShareToken, hashPassword, isAdmin, newId, newToken } from './auth';
import { QUOTA, fetchUsageStats } from './stats';

const app = new Hono<{ Bindings: Env }>();

// ---------- 健康检查 ----------
app.get('/api/health', (c) => c.json({ ok: true }));

// ---------- 管理端鉴权中间件 ----------
async function adminAuth(c: Context<{ Bindings: Env }>, next: Next) {
  if (!isAdmin(c.req.raw, c.env.ADMIN_SECRET)) {
    return c.json({ error: 'unauthorized' }, 401);
  }
  await next();
}
app.use('/api/docs', adminAuth);
app.use('/api/docs/*', adminAuth);
app.use('/api/images', adminAuth);
app.use('/api/spaces', adminAuth);
app.use('/api/spaces/*', adminAuth);
app.use('/api/stats', adminAuth);

async function spaceExists(db: D1Database, id: string): Promise<boolean> {
  const row = await db.prepare('SELECT id FROM spaces WHERE id = ?').bind(id).first();
  return row !== null;
}

/** multipart 上传的文件条目（workers-types 将 FormData.get 标为 string | null，此处做运行时校验） */
interface UploadedFile {
  name: string;
  size: number;
  type: string;
  stream(): ReadableStream;
}

function asUpload(value: unknown): UploadedFile | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Partial<UploadedFile>;
  if (typeof v.name !== 'string' || typeof v.size !== 'number') return null;
  if (typeof v.type !== 'string' || typeof v.stream !== 'function') return null;
  return v as UploadedFile;
}

type ShareFailReason = 'forbidden' | 'password_required' | 'invalid_password';

function shareError(c: Context<{ Bindings: Env }>, reason: ShareFailReason): Response {
  if (reason === 'password_required') return c.json({ error: 'password_required' }, 401);
  if (reason === 'invalid_password') return c.json({ error: 'invalid_password' }, 403);
  return c.json({ error: 'forbidden' }, 403);
}

// ---------- 管理端：文档列表（支持 doc_type / space_id 过滤，space_id=none 表示未分组） ----------
app.get('/api/docs', async (c) => {
  const type = c.req.query('type');
  const spaceId = c.req.query('space_id');
  const conditions = ['d.is_deleted = 0'];
  const params: string[] = [];
  if (type && ['md', 'txt', 'docx', 'pdf'].includes(type)) {
    conditions.push('d.doc_type = ?');
    params.push(type);
  }
  if (spaceId === 'none') {
    conditions.push('d.space_id IS NULL');
  } else if (spaceId) {
    conditions.push('d.space_id = ?');
    params.push(spaceId);
  }
  const sql = `
    SELECT d.id, d.title, d.doc_type, d.r2_key, d.space_id, d.version, d.created_at, d.updated_at,
           s.read_token, s.edit_token, s.expires_at, s.revoked, (s.password_hash IS NOT NULL) AS has_password,
           s.read_can_edit, s.edit_can_edit
    FROM documents d
    LEFT JOIN shares s ON s.doc_id = d.id
    WHERE ${conditions.join(' AND ')}
    ORDER BY d.updated_at DESC`;
  const { results } = await c.env.DB.prepare(sql).bind(...params).all();
  return c.json({ docs: results });
});

// ---------- 管理端：新建 md/txt ----------
app.post('/api/docs', async (c) => {
  const body = await c.req.json<{ title?: string; doc_type?: string; space_id?: string | null }>().catch(() => null);
  const title = body?.title?.trim() || '未命名文档';
  if (body?.doc_type !== 'md' && body?.doc_type !== 'txt') {
    return c.json({ error: 'doc_type 仅支持 md / txt' }, 400);
  }
  const spaceId = body?.space_id ?? null;
  if (spaceId && !(await spaceExists(c.env.DB, spaceId))) {
    return c.json({ error: '库不存在' }, 400);
  }
  const now = Date.now();
  const docId = newId();
  const share = { id: newId(), read_token: newToken(), edit_token: newToken() };
  await c.env.DB.batch([
    c.env.DB.prepare(
      'INSERT INTO documents (id, title, doc_type, content, space_id, version, is_deleted, created_at, updated_at) VALUES (?, ?, ?, \'\', ?, 1, 0, ?, ?)',
    ).bind(docId, title, body.doc_type, spaceId, now, now),
    c.env.DB.prepare(
      'INSERT INTO shares (id, doc_id, read_token, edit_token, expires_at, revoked, created_at) VALUES (?, ?, ?, ?, NULL, 0, ?)',
    ).bind(share.id, docId, share.read_token, share.edit_token, now),
  ]);
  return c.json({
    doc: {
      id: docId, title, doc_type: body.doc_type, content: '', space_id: spaceId, version: 1,
      created_at: now, updated_at: now,
      read_token: share.read_token, edit_token: share.edit_token,
    },
  }, 201);
});

// ---------- 管理端：重命名 / 移动所属库 ----------
app.patch('/api/docs/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json<{ title?: string; space_id?: string | null }>().catch(() => null);
  if (!body) return c.json({ error: '请求体无效' }, 400);
  const sets: string[] = [];
  const params: (string | number | null)[] = [];
  if (typeof body.title === 'string') {
    const title = body.title.trim();
    if (!title) return c.json({ error: 'title 不能为空' }, 400);
    sets.push('title = ?');
    params.push(title);
  }
  if ('space_id' in body) {
    const target = body.space_id ?? null;
    if (target !== null && !(await spaceExists(c.env.DB, target))) {
      return c.json({ error: '库不存在' }, 400);
    }
    sets.push('space_id = ?');
    params.push(target);
  }
  if (sets.length === 0) return c.json({ error: '没有可更新的字段' }, 400);
  sets.push('updated_at = ?');
  params.push(Date.now(), id);
  const res = await c.env.DB.prepare(
    `UPDATE documents SET ${sets.join(', ')} WHERE id = ? AND is_deleted = 0`,
  ).bind(...params).run();
  if (res.meta.changes === 0) return c.json({ error: 'not found' }, 404);
  return c.json({ ok: true });
});

// ---------- 管理端：用量统计（Cloudflare 官方 API，需 CF_API_TOKEN） ----------
app.get('/api/stats', async (c) => {
  const stats = await fetchUsageStats(c.env).catch((e: unknown) => {
    throw new Error(e instanceof Error ? e.message : 'Cloudflare API 调用失败');
  });
  if (!stats) return c.json({ configured: false });
  return c.json({ configured: true, stats, quota: QUOTA });
});

// ---------- 管理端：库列表（含文档数） ----------
app.get('/api/spaces', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT s.id, s.name, s.created_at, s.updated_at,
            (SELECT COUNT(*) FROM documents d WHERE d.space_id = s.id AND d.is_deleted = 0) AS doc_count
     FROM spaces s ORDER BY s.created_at ASC`,
  ).all();
  return c.json({ spaces: results });
});

// ---------- 管理端：新建库 ----------
app.post('/api/spaces', async (c) => {
  const body = await c.req.json<{ name?: string }>().catch(() => null);
  const name = body?.name?.trim();
  if (!name) return c.json({ error: 'name 不能为空' }, 400);
  const now = Date.now();
  const id = newId();
  await c.env.DB.prepare(
    'INSERT INTO spaces (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)',
  ).bind(id, name, now, now).run();
  return c.json({ space: { id, name, created_at: now, updated_at: now, doc_count: 0 } }, 201);
});

// ---------- 管理端：重命名库 ----------
app.patch('/api/spaces/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json<{ name?: string }>().catch(() => null);
  const name = body?.name?.trim();
  if (!name) return c.json({ error: 'name 不能为空' }, 400);
  const res = await c.env.DB.prepare(
    'UPDATE spaces SET name = ?, updated_at = ? WHERE id = ?',
  ).bind(name, Date.now(), id).run();
  if (res.meta.changes === 0) return c.json({ error: 'not found' }, 404);
  return c.json({ ok: true });
});

// ---------- 管理端：删除库（库内文档置为未分组，不删文档） ----------
app.delete('/api/spaces/:id', async (c) => {
  const id = c.req.param('id');
  const res = await c.env.DB.batch([
    c.env.DB.prepare('UPDATE documents SET space_id = NULL WHERE space_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM spaces WHERE id = ?').bind(id),
  ]);
  if (res[1].meta.changes === 0) return c.json({ error: 'not found' }, 404);
  return c.json({ ok: true });
});

// ---------- 管理端：删除（软删除 / ?hard=1 彻底删除） ----------
app.delete('/api/docs/:id', async (c) => {
  const id = c.req.param('id');
  if (c.req.query('hard') === '1') {
    const doc = await c.env.DB.prepare('SELECT r2_key FROM documents WHERE id = ?').bind(id)
      .first<Pick<DocumentRow, 'r2_key'>>();
    if (!doc) return c.json({ error: 'not found' }, 404);
    const objectsToDelete: string[] = [];
    if (doc.r2_key) objectsToDelete.push(doc.r2_key);
    // 连同该文档的图片附件一起清理
    const images = await c.env.BUCKET.list({ prefix: `images/${id}/` });
    for (const obj of images.objects) objectsToDelete.push(obj.key);
    if (objectsToDelete.length > 0) await c.env.BUCKET.delete(objectsToDelete);
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM shares WHERE doc_id = ?').bind(id),
      c.env.DB.prepare('DELETE FROM documents WHERE id = ?').bind(id),
    ]);
    return c.json({ ok: true, hard: true });
  }
  const res = await c.env.DB.prepare(
    'UPDATE documents SET is_deleted = 1, updated_at = ? WHERE id = ? AND is_deleted = 0',
  ).bind(Date.now(), id).run();
  if (res.meta.changes === 0) return c.json({ error: 'not found' }, 404);
  return c.json({ ok: true });
});

// ---------- 管理端：上传 .docx / .pdf ----------
app.post('/api/docs/upload', async (c) => {
  const form = await c.req.formData().catch(() => null);
  if (!form) return c.json({ error: '表单无效' }, 400);
  const file = asUpload(form.get('file'));
  if (!file) return c.json({ error: '缺少 file 字段' }, 400);
  const name = file.name || '未命名文件';
  const ext = name.toLowerCase().split('.').pop();
  if (ext !== 'docx' && ext !== 'pdf') {
    return c.json({ error: '仅支持 .docx / .pdf' }, 400);
  }
  if (file.size > MAX_FILE_SIZE) {
    return c.json({ error: '文件超过 20MB 上限' }, 413);
  }
  const spaceId = form.get('space_id');
  if (typeof spaceId === 'string' && spaceId && !(await spaceExists(c.env.DB, spaceId))) {
    return c.json({ error: '库不存在' }, 400);
  }
  const now = Date.now();
  const docId = newId();
  const r2Key = `files/${docId}.${ext}`;
  await c.env.BUCKET.put(r2Key, file.stream(), {
    httpMetadata: { contentType: ext === 'pdf' ? PDF_MIME : DOCX_MIME },
  });
  const share = { id: newId(), read_token: newToken(), edit_token: newToken() };
  await c.env.DB.batch([
    c.env.DB.prepare(
      'INSERT INTO documents (id, title, doc_type, content, r2_key, space_id, version, is_deleted, created_at, updated_at) VALUES (?, ?, ?, \'\', ?, ?, 1, 0, ?, ?)',
    ).bind(docId, name, ext, r2Key, typeof spaceId === 'string' && spaceId ? spaceId : null, now, now),
    c.env.DB.prepare(
      'INSERT INTO shares (id, doc_id, read_token, edit_token, expires_at, revoked, created_at) VALUES (?, ?, ?, ?, NULL, 0, ?)',
    ).bind(share.id, docId, share.read_token, share.edit_token, now),
  ]);
  return c.json({
    doc: {
      id: docId, title: name, doc_type: ext, r2_key: r2Key,
      space_id: typeof spaceId === 'string' && spaceId ? spaceId : null,
      version: 1, created_at: now, updated_at: now,
      read_token: share.read_token, edit_token: share.edit_token,
    },
  }, 201);
});

// ---------- 管理端：分享管理（重置 / 吊销 / 恢复 / 设置过期） ----------
app.post('/api/docs/:id/share/reset', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json<{
    action?: string;
    expires_at?: number | null;
    password?: string | null;
    link?: string;
    mode?: string;
  }>().catch(() => null);
  const action = body?.action;
  if (
    action !== 'reset' &&
    action !== 'revoke' &&
    action !== 'unrevoke' &&
    action !== 'expire' &&
    action !== 'password' &&
    action !== 'mode'
  ) {
    return c.json({ error: 'action 须为 reset / revoke / unrevoke / expire / password / mode' }, 400);
  }
  const share = await c.env.DB.prepare('SELECT * FROM shares WHERE doc_id = ?').bind(id)
    .first<ShareRow>();
  if (!share) return c.json({ error: 'not found' }, 404);
  if (action === 'reset') {
    // 重置：双 token 全部换新并解除吊销，旧链接立即失效
    await c.env.DB.prepare('UPDATE shares SET read_token = ?, edit_token = ?, revoked = 0 WHERE id = ?')
      .bind(newToken(), newToken(), share.id).run();
  } else if (action === 'revoke' || action === 'unrevoke') {
    await c.env.DB.prepare('UPDATE shares SET revoked = ? WHERE id = ?')
      .bind(action === 'revoke' ? 1 : 0, share.id).run();
  } else if (action === 'password') {
    const password = body?.password ?? null;
    if (password !== null && !/^\d{2,4}$/.test(password)) {
      return c.json({ error: '密码须为 2-4 位数字' }, 400);
    }
    const hash = password === null ? null : await hashPassword(password);
    await c.env.DB.prepare('UPDATE shares SET password_hash = ? WHERE id = ?')
      .bind(hash, share.id).run();
  } else if (action === 'mode') {
    // 切换已发出链接的只读/读写权限，token（URL）不变
    const link = body?.link;
    const canEdit = body?.mode;
    if ((link !== 'read' && link !== 'edit') || (canEdit !== 'view' && canEdit !== 'edit')) {
      return c.json({ error: 'link 须为 read / edit，mode 须为 view / edit' }, 400);
    }
    const column = link === 'read' ? 'read_can_edit' : 'edit_can_edit';
    await c.env.DB.prepare(`UPDATE shares SET ${column} = ? WHERE id = ?`)
      .bind(canEdit === 'edit' ? 1 : 0, share.id).run();
  } else {
    const expiresAt = body?.expires_at ?? null;
    if (expiresAt !== null && (typeof expiresAt !== 'number' || expiresAt <= Date.now())) {
      return c.json({ error: 'expires_at 须为将来的毫秒时间戳或 null（永久）' }, 400);
    }
    await c.env.DB.prepare('UPDATE shares SET expires_at = ? WHERE id = ?')
      .bind(expiresAt, share.id).run();
  }
  const updated = await c.env.DB.prepare('SELECT * FROM shares WHERE id = ?').bind(share.id)
    .first<ShareRow>();
  return c.json({ share: updated });
});

// ---------- 管理端：图片上传（Markdown 插图） ----------
app.post('/api/images', async (c) => {
  const form = await c.req.formData().catch(() => null);
  if (!form) return c.json({ error: '表单无效' }, 400);
  const file = asUpload(form.get('file'));
  const docId = form.get('doc_id');
  if (!file || typeof docId !== 'string' || !docId) {
    return c.json({ error: '缺少 file 或 doc_id 字段' }, 400);
  }
  if (!file.type.startsWith('image/')) return c.json({ error: '仅支持图片' }, 400);
  if (file.size > MAX_IMAGE_SIZE) return c.json({ error: '图片超过 5MB 上限' }, 413);
  const doc = await c.env.DB.prepare(
    'SELECT id FROM documents WHERE id = ? AND is_deleted = 0 AND doc_type IN (\'md\', \'txt\')',
  ).bind(docId).first();
  if (!doc) return c.json({ error: '文档不存在' }, 404);
  const ext = (file.name.toLowerCase().split('.').pop() || 'png').replace(/[^a-z0-9]/g, '') || 'png';
  const name = `${newId()}.${ext}`;
  await c.env.BUCKET.put(`images/${docId}/${name}`, file.stream(), {
    httpMetadata: { contentType: file.type },
  });
  return c.json({ url: `/api/public/images/${docId}/${name}` }, 201);
});

// ---------- 公共：读取文档（read/edit token → view/edit 模式） ----------
app.get('/api/public/docs/:id', async (c) => {
  const id = c.req.param('id');
  const token = c.req.query('token') ?? '';
  const password = c.req.query('password');
  const doc = await c.env.DB.prepare(
    'SELECT id, title, doc_type, content, r2_key, version, updated_at FROM documents WHERE id = ? AND is_deleted = 0',
  ).bind(id).first<DocumentRow>();
  if (!doc) return c.json({ error: 'not found' }, 404);
  const check = await checkShareToken(c.env.DB, id, token, password);
  if (!check.ok) return shareError(c, check.reason);
  return c.json({ doc: { ...doc, content: doc.r2_key ? '' : doc.content }, mode: check.mode });
});

// ---------- 公共：保存（仅 edit_token，乐观锁） ----------
app.put('/api/public/docs/:id', async (c) => {
  const id = c.req.param('id');
  const token = c.req.query('token') ?? '';
  const password = c.req.query('password');
  const doc = await c.env.DB.prepare(
    'SELECT id, doc_type, content, version FROM documents WHERE id = ? AND is_deleted = 0',
  ).bind(id).first<DocumentRow>();
  if (!doc) return c.json({ error: 'not found' }, 404);
  const check = await checkShareToken(c.env.DB, id, token, password);
  if (!check.ok) return shareError(c, check.reason);
  if (check.mode !== 'edit') return c.json({ error: '只读链接无写入权限' }, 403);
  if (doc.doc_type !== 'md' && doc.doc_type !== 'txt') {
    return c.json({ error: '该文档类型不支持编辑' }, 400);
  }
  const body = await c.req.json<{ content?: string; version?: number; title?: string }>().catch(() => null);
  if (typeof body?.content !== 'string' || typeof body?.version !== 'number') {
    return c.json({ error: '需要 content 与 version' }, 400);
  }
  // 标题可选：与内容同权（编辑链接即可修改），非空才更新
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const res = title
    ? await c.env.DB.prepare(
        'UPDATE documents SET content = ?, title = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?',
      ).bind(body.content, title, Date.now(), id, body.version).run()
    : await c.env.DB.prepare(
        'UPDATE documents SET content = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?',
      ).bind(body.content, Date.now(), id, body.version).run();
  if (res.meta.changes === 0) {
    const current = await c.env.DB.prepare(
      'SELECT content, version FROM documents WHERE id = ?',
    ).bind(id).first<Pick<DocumentRow, 'content' | 'version'>>();
    return c.json({ error: 'conflict', version: current?.version, content: current?.content }, 409);
  }
  return c.json({ ok: true, version: body.version + 1 });
});

// ---------- 公共：流式输出 R2 原文件（.docx/.pdf，download=1 触发下载） ----------
app.get('/api/public/files/:id', async (c) => {
  const id = c.req.param('id');
  const token = c.req.query('token') ?? '';
  const password = c.req.query('password');
  const doc = await c.env.DB.prepare(
    'SELECT title, r2_key FROM documents WHERE id = ? AND is_deleted = 0',
  ).bind(id).first<Pick<DocumentRow, 'title' | 'r2_key'>>();
  if (!doc?.r2_key) return c.json({ error: 'not found' }, 404);
  const check = await checkShareToken(c.env.DB, id, token, password);
  if (!check.ok) return shareError(c, check.reason);
  const object = await c.env.BUCKET.get(doc.r2_key);
  if (!object) return c.json({ error: 'not found' }, 404);
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('etag', object.httpEtag);
  if (c.req.query('download') === '1') {
    headers.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(doc.title)}`);
  }
  return c.body(object.body, { headers });
});

// ---------- 公共：图片访问（URL 携带任一有效 token，权限跟随所属文档） ----------
app.get('/api/public/images/:docId/:name', async (c) => {
  const docId = c.req.param('docId');
  const name = c.req.param('name');
  const token = c.req.query('token') ?? '';
  const password = c.req.query('password');
  const check = await checkShareToken(c.env.DB, docId, token, password);
  if (!check.ok) return shareError(c, check.reason);
  const object = await c.env.BUCKET.get(`images/${docId}/${name}`);
  if (!object) return c.json({ error: 'not found' }, 404);
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  return c.body(object.body, { headers });
});

// ---------- 非 API 路径回退到静态资产（SPA 前端） ----------
app.notFound((c) => c.env.ASSETS.fetch(c.req.raw));

export default app;
