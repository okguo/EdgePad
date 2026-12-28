import { Hono } from 'hono';
import type { DocumentRow, Env } from './types';
import { DOCX_MIME, MAX_FILE_SIZE, MAX_IMAGE_SIZE, PDF_MIME } from './types';
import { checkShareToken, isAdmin, newId, newToken } from './auth';

const app = new Hono<{ Bindings: Env }>();

// ---------- 健康检查 ----------
app.get('/api/health', (c) => c.json({ ok: true }));

// ---------- 管理端鉴权中间件 ----------
app.use('/api/docs', async (c, next) => {
  if (!isAdmin(c.req.raw, c.env.ADMIN_SECRET)) {
    return c.json({ error: 'unauthorized' }, 401);
  }
  await next();
});
app.use('/api/docs/*', async (c, next) => {
  if (!isAdmin(c.req.raw, c.env.ADMIN_SECRET)) {
    return c.json({ error: 'unauthorized' }, 401);
  }
  await next();
});
app.use('/api/images', async (c, next) => {
  if (!isAdmin(c.req.raw, c.env.ADMIN_SECRET)) {
    return c.json({ error: 'unauthorized' }, 401);
  }
  await next();
});

// ---------- 管理端：文档列表 ----------
app.get('/api/docs', async (c) => {
  const type = c.req.query('type');
  const base = `
    SELECT d.id, d.title, d.doc_type, d.r2_key, d.version, d.created_at, d.updated_at,
           s.read_token, s.edit_token
    FROM documents d
    LEFT JOIN shares s ON s.doc_id = d.id
    WHERE d.is_deleted = 0`;
  const stmt = type && ['md', 'txt', 'docx', 'pdf'].includes(type)
    ? c.env.DB.prepare(`${base} AND d.doc_type = ? ORDER BY d.updated_at DESC`).bind(type)
    : c.env.DB.prepare(`${base} ORDER BY d.updated_at DESC`);
  const { results } = await stmt.all();
  return c.json({ docs: results });
});

// ---------- 管理端：新建 md/txt ----------
app.post('/api/docs', async (c) => {
  const body = await c.req.json<{ title?: string; doc_type?: string }>().catch(() => null);
  const title = body?.title?.trim() || '未命名文档';
  if (body?.doc_type !== 'md' && body?.doc_type !== 'txt') {
    return c.json({ error: 'doc_type 仅支持 md / txt' }, 400);
  }
  const now = Date.now();
  const docId = newId();
  const share = { id: newId(), read_token: newToken(), edit_token: newToken() };
  await c.env.DB.batch([
    c.env.DB.prepare(
      'INSERT INTO documents (id, title, doc_type, content, version, is_deleted, created_at, updated_at) VALUES (?, ?, ?, \'\', 1, 0, ?, ?)',
    ).bind(docId, title, body.doc_type, now, now),
    c.env.DB.prepare(
      'INSERT INTO shares (id, doc_id, read_token, edit_token, expires_at, revoked, created_at) VALUES (?, ?, ?, ?, NULL, 0, ?)',
    ).bind(share.id, docId, share.read_token, share.edit_token, now),
  ]);
  return c.json({
    doc: {
      id: docId, title, doc_type: body.doc_type, content: '', version: 1,
      created_at: now, updated_at: now,
      read_token: share.read_token, edit_token: share.edit_token,
    },
  }, 201);
});

// ---------- 管理端：重命名 ----------
app.patch('/api/docs/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json<{ title?: string }>().catch(() => null);
  const title = body?.title?.trim();
  if (!title) return c.json({ error: 'title 不能为空' }, 400);
  const res = await c.env.DB.prepare(
    'UPDATE documents SET title = ?, updated_at = ? WHERE id = ? AND is_deleted = 0',
  ).bind(title, Date.now(), id).run();
  if (res.meta.changes === 0) return c.json({ error: 'not found' }, 404);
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
  const file = form?.get('file');
  if (!(file instanceof File)) return c.json({ error: '缺少 file 字段' }, 400);
  const name = file.name || '未命名文件';
  const ext = name.toLowerCase().split('.').pop();
  if (ext !== 'docx' && ext !== 'pdf') {
    return c.json({ error: '仅支持 .docx / .pdf' }, 400);
  }
  if (file.size > MAX_FILE_SIZE) {
    return c.json({ error: '文件超过 20MB 上限' }, 413);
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
      'INSERT INTO documents (id, title, doc_type, content, r2_key, version, is_deleted, created_at, updated_at) VALUES (?, ?, ?, \'\', ?, 1, 0, ?, ?)',
    ).bind(docId, name, ext, r2Key, now, now),
    c.env.DB.prepare(
      'INSERT INTO shares (id, doc_id, read_token, edit_token, expires_at, revoked, created_at) VALUES (?, ?, ?, ?, NULL, 0, ?)',
    ).bind(share.id, docId, share.read_token, share.edit_token, now),
  ]);
  return c.json({
    doc: {
      id: docId, title: name, doc_type: ext, r2_key: r2Key, version: 1,
      created_at: now, updated_at: now,
      read_token: share.read_token, edit_token: share.edit_token,
    },
  }, 201);
});

// ---------- 管理端：图片上传（Markdown 插图） ----------
app.post('/api/images', async (c) => {
  const form = await c.req.formData().catch(() => null);
  const file = form?.get('file');
  const docId = form?.get('doc_id');
  if (!(file instanceof File) || typeof docId !== 'string' || !docId) {
    return c.json({ error: '缺少 file 或 doc_id 字段' }, 400);
  }
  if (!file.type.startsWith('image/')) return c.json({ error: '仅支持图片' }, 400);
  if (file.size > MAX_IMAGE_SIZE) return c.json({ error: '图片超过 5MB 上限' }, 413);
  const doc = await c.env.DB.prepare(
    'SELECT id FROM documents WHERE id = ? AND is_deleted = 0 AND doc_type IN (\'md\', \'txt\')',
  ).bind(docId).first();
  if (!doc) return c.json({ error: '文档不存在' }, 404);
  const ext = (file.name.toLowerCase().split('.').pop() || 'png').replace(/[^a-z0-9]/g, '') || 'png';
  const key = `images/${docId}/${newId()}.${ext}`;
  await c.env.BUCKET.put(key, file.stream(), {
    httpMetadata: { contentType: file.type },
  });
  return c.json({ url: `/api/public/images/${key}` }, 201);
});

// ---------- 公共：读取文档（read/edit token → view/edit 模式） ----------
app.get('/api/public/docs/:id', async (c) => {
  const id = c.req.param('id');
  const token = c.req.query('token') ?? '';
  const doc = await c.env.DB.prepare(
    'SELECT id, title, doc_type, content, r2_key, version, updated_at FROM documents WHERE id = ? AND is_deleted = 0',
  ).bind(id).first<DocumentRow>();
  if (!doc) return c.json({ error: 'not found' }, 404);
  const check = await checkShareToken(c.env.DB, id, token);
  if (!check) return c.json({ error: 'forbidden' }, 403);
  return c.json({ doc: { ...doc, content: doc.r2_key ? '' : doc.content }, mode: check.mode });
});

// ---------- 公共：保存（仅 edit_token，乐观锁） ----------
app.put('/api/public/docs/:id', async (c) => {
  const id = c.req.param('id');
  const token = c.req.query('token') ?? '';
  const doc = await c.env.DB.prepare(
    'SELECT id, doc_type, content, version FROM documents WHERE id = ? AND is_deleted = 0',
  ).bind(id).first<DocumentRow>();
  if (!doc) return c.json({ error: 'not found' }, 404);
  const check = await checkShareToken(c.env.DB, id, token);
  if (!check) return c.json({ error: 'forbidden' }, 403);
  if (check.mode !== 'edit') return c.json({ error: '只读链接无写入权限' }, 403);
  if (doc.doc_type !== 'md' && doc.doc_type !== 'txt') {
    return c.json({ error: '该文档类型不支持编辑' }, 400);
  }
  const body = await c.req.json<{ content?: string; version?: number }>().catch(() => null);
  if (typeof body?.content !== 'string' || typeof body?.version !== 'number') {
    return c.json({ error: '需要 content 与 version' }, 400);
  }
  const res = await c.env.DB.prepare(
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
  const doc = await c.env.DB.prepare(
    'SELECT title, r2_key FROM documents WHERE id = ? AND is_deleted = 0',
  ).bind(id).first<Pick<DocumentRow, 'title' | 'r2_key'>>();
  if (!doc?.r2_key) return c.json({ error: 'not found' }, 404);
  const check = await checkShareToken(c.env.DB, id, token);
  if (!check) return c.json({ error: 'forbidden' }, 403);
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

// ---------- 公共：图片访问（URL 携带任一有效 token） ----------
app.get('/api/public/images/:key{.+}', async (c) => {
  const key = c.req.param('key');
  const token = c.req.query('token') ?? '';
  // key 形如 images/<docId>/<name>，图片权限跟随所属文档
  const docId = key.split('/')[1] ?? '';
  if (!docId) return c.json({ error: 'not found' }, 404);
  const check = await checkShareToken(c.env.DB, docId, token);
  if (!check) return c.json({ error: 'forbidden' }, 403);
  const object = await c.env.BUCKET.get(key);
  if (!object) return c.json({ error: 'not found' }, 404);
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  return c.body(object.body, { headers });
});

export default app;
