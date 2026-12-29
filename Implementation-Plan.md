# EdgePad 分步实施计划

> 依据 `Requirement.md`（PRD v1.0）制定。里程碑沿用 PRD 的 M1 → M2 → M3，之后接 P1（历史快照）
> 与 Phase 2（实时协同增强）。每一步给出产出物与验收标准，可逐步提交、逐步验证。

> **当前进度（2026-12 更新）**：Step 0、M1 ✅（含库/知识库分组）、M2 ✅（含分享访问密码）、
> M3 ✅ 已完成并验收。**已上线：https://pad.yeeook.com**。
> 迭代需求（均已上线）：库/知识库分组、分享访问密码、链接权限可切换、文章内标题编辑、
> 亮/暗主题、用量统计（Cloudflare 官方 API，需 `CF_API_TOKEN`）。
> 部署架构变更：因 Cloudflare 账户级 Pages 限制，前端改由 Workers Static Assets 托管（同域零 CORS）。

## 总览

| 阶段 | 目标 | 状态 | 关键产出 |
| --- | --- | --- | --- |
| Step 0 | 工程脚手架 | ✅ 已完成 | Monorepo + Wrangler + D1/R2 资源就绪 |
| M1 | 骨架跑通 | ✅ 已完成 | 单人可新建、编辑、保存 Markdown/TXT；库分组 |
| M2 | 权限与预览 | ✅ 已完成 | 双 Token 分享鉴权 + 访问密码 + .docx/.pdf 只读预览与下载 |
| M3 | 导出与上线 | ✅ 已完成 | 移动端适配 + @media print 导出 + Workers 静态托管上线（pad.yeeook.com） |
| P1 | 历史快照 | ⬜ 未开始 | 快照写入与版本回退 |
| Phase 2 | 实时协同（增强） | ⬜ 未开始 | Yjs + Durable Objects 实时光标与无冲突合并 |

---

## Step 0：工程脚手架

**任务**

1. 初始化 Monorepo：`web/`（Vue 3 + Vite + TailwindCSS）与 `worker/`（Workers API）。
2. 创建 `wrangler.toml`：声明 D1 数据库绑定、R2 bucket 绑定、环境变量（`ADMIN_SECRET`）。
3. 开通 Cloudflare 资源：D1 实例、R2 bucket、Pages 项目；配置本地开发代理（`vite dev` → Workers 本地）。
4. 建立代码规范与提交约定（lint / format / 基础 CI 可选）。

**验收**：`npm run dev` 同时拉起前端与 Worker 本地环境；Worker 可访问 D1 与 R2 绑定。

---

## M1：骨架跑通

### Step 1.1 — D1 建表与迁移

- 编写迁移 SQL：`documents`、`shares` 两张表（字段见 PRD 第 5 节），`snapshots` 表预留至 P1；随后 `spaces` 表与 `documents.space_id` 以独立迁移追加（迁移只增不改）。
- `version` 初始为 1；`is_deleted` 默认 0；`shares` 的 `read_token` / `edit_token` 建唯一索引。

**验收**：迁移在本地与远端 D1 均可重复执行；表结构与 PRD 一致。

### Step 1.2 — Workers 管理端 API

- `GET /api/docs`：文档列表（支持 `doc_type`、`space_id` 筛选，`space_id=none` 为未分组）。
- `POST /api/docs`：新建 `md` / `txt` 文档（可选归属库），同时生成默认 `read_token` / `edit_token`。
- `PATCH /api/docs/:id`：重命名 / 移动所属库。
- `GET/POST/PATCH/DELETE /api/spaces`：库（知识库）管理；删除库时文档移入未分组。
- `DELETE /api/docs/:id`：软删除；支持 `?hard=1` 彻底删除并清理 R2 对象。
- 管理端鉴权中间件：校验 `ADMIN_SECRET`（环境变量；未配置时内置默认值 `122333`，生产用 `wrangler secret put` 覆盖，后续可升级 Cloudflare Access）。

**验收**：接口可用 curl 全流程调用；无鉴权请求返回 401。

### Step 1.3 — 文件上传接口

- `POST /api/docs/upload`：接收 `.docx` / `.pdf`（≤ 20MB），写入 R2，在 D1 创建 `doc_type` 记录。
- 图片上传接口：接收图片（≤ 5MB）写入 R2 附件目录，返回可访问 URL（供 Markdown 插图）。

**验收**：超限/类型不符返回 4xx；上传成功后可经 R2 key 取回文件。

### Step 1.4 — 前端文档列表与编辑器

- 文档列表页：左侧边栏库导航（全部 / 未分组 / 各库，移动端抽屉），新建（归属当前选中库）、重命名、移动、删除入口。
- 编辑页：接入 Tiptap，支持标题、列表、代码块、表格、引用；图片粘贴 → 上传 R2 → 插入链接。
- 保存逻辑：手动保存 + 防抖自动保存（停止输入 ≥ 2s）；提交携带 `version`。
- `PUT /api/public/docs/:id?token=xxx`：version 一致则更新并 +1，不一致返回 `409`；前端弹冲突提示（刷新拉取 / 另存副本）。

**验收（M1 出口）**：单人完成"新建 → 编辑 → 自动保存 → 刷新后内容仍在"闭环；模拟并发提交触发 409 且可恢复。

---

## M2：权限与预览

### Step 2.1 — 双 Token 分享鉴权

- `GET /api/public/docs/:id?token=xxx`：校验 Token（存在、未吊销 `revoked = 0`、未过期 `expires_at`），返回文档元数据、正文与权限模式（`view` / `edit`）。
- 写接口仅接受 `edit_token`；只读 Token 写入一律 `403`（服务端二次校验，不依赖前端隐藏）。
- `POST /api/docs/:id/share/reset`：重置（双 Token 换新）/ 吊销 / 恢复 / 过期时间（管理端鉴权）。
- **访问密码（迭代需求）**：`shares.password_hash` 存储 2-4 位数字密码哈希；设置后全部公共端点要求 `password` 参数，缺失返回 `401 password_required`，错误延迟 500ms 返回 `403 invalid_password`；未设即完全开放。
- **链接权限可切换（迭代需求）**：`shares.read_can_edit` / `edit_can_edit` 标志决定所匹配 token 的权限；管理员可将已发出链接在只读⇄读写间切换（URL 不变），`share/reset` 增加 `action=mode {link, mode}`。

**验收**：只读链接写入返回 403；吊销后两种链接均失效。

### Step 2.2 — 前端双模式与分享管理

- 解析 `?mode=view&token=...` / `?mode=edit&token=...`：view 模式隐藏工具栏、编辑器置只读；edit 模式进入完整编辑。
- 分享管理面板（管理员）：复制只读/编辑链接、重置、吊销/恢复、过期时间、设置/取消访问密码。
- 访问密码门禁：设有密码的文档，访客先输入密码（会话记住），后续请求自动携带。

**验收**：同一文档两条链接分别表现为只读与可编辑。

### Step 2.3 — .docx / .pdf 只读预览与下载

- `GET /api/public/files/:id?token=xxx`：校验 Token 后流式代理输出 R2 文件；`download=1` 触发附件下载。
- 预览页：`.docx` 用 `docx-preview` 渲染段落/表格/基础样式；`.pdf` 用 PDF.js 分页渲染，支持移动端双指缩放与翻页；均提供"下载原文件"按钮。

**验收（M2 出口）**：上传的 .docx / .pdf 可通过只读链接在线预览并下载；无 Token、错误 Token、吊销、过期、缺密码、错密码均被正确拒绝。

---

## M3：导出与上线

### Step 3.1 — 移动端适配

- 顶部/底部工具栏支持横向滚动或折叠。
- 处理 iOS Safari / Android Chrome 虚拟键盘弹出时的视口缩放（visualViewport 适配）。

**验收**：真机（或模拟器）完成阅读与编辑，键盘弹起不遮挡正文与工具栏。

### Step 3.2 — 导出（PDF / Word / TXT）

- 编辑/只读视图提供「导出」菜单：PDF（`window.print()`）、Word（HTML 兼容 `.doc`）、TXT（Markdown 源码），全部纯前端实现。
- `@media print` 样式：隐藏导航栏、工具栏、侧边栏，仅保留正文；代码块、表格、图片 `break-inside: avoid`。
- Word 导出带 UTF-8 BOM 与 Office 命名空间（中文不乱码、Word/WPS 可打开）；TXT 导出带 BOM 的 text/plain。

**验收**：打印预览仅含正文且分页不截断代码块/表格/图片。

### Step 3.3 — 部署与域名（实际采用 Workers Static Assets）

- **架构变更**：Pages 遭 Cloudflare 账户级限制（code 8000036），改用 Workers Static Assets——Worker 同时托管前端静态产物与 API。
- `wrangler.toml`：`[assets]`（`directory = ../web/dist`，`binding = "ASSETS"`，`not_found_handling = single-page-application`）+ 路由 `pad.yeeook.com/*`；Hono `app.notFound` 回退 `env.ASSETS.fetch`。
- 部署：`vite build` 后 `wrangler deploy`，全站经自定义域名 HTTPS 提供服务，前后端同域无 CORS。
- 管理端保持 `ADMIN_SECRET`（用户确认，不接 Cloudflare Access）。
- 注意 TOML 顺序：`[assets]` 须在 `[[d1_databases]]` / `[[r2_buckets]]` 之后定义，且 wrangler 4 需显式 `binding = "ASSETS"`。

**验收（M3 出口）**：自定义域名下完成 M1–M3 全部功能回归（https://pad.yeeook.com 已验证：SPA 200 / SPA 回退 200 / API 200 / 建文档-保存-读取全链路 / 未鉴权 401）。

---

## P1：历史快照

- 触发时机：文档大改（内容差异阈值）或定时保存。
- 快照内容写入 R2 快照目录，`snapshots` 表记录 `doc_id` / `version` / `r2_key` / `created_at`。
- 前端提供版本列表与"回退到此版本"（回退即生成新 version，不覆盖历史）。

**验收**：误删内容后可通过快照列表回退恢复。

---

## Phase 2：实时协同增强（MVP 之后）

- 接入 Yjs + Cloudflare Durable Objects：毫秒级多人实时光标与无冲突合并，替代乐观锁方案。
- 前提：M1–P1 稳定上线且确有实时协同需求；架构上不得因 Phase 1 实现阻碍本次升级（见 `goal-and-requirements.md` 技术选型）。

---

## 风险与护栏（全程执行）

- **安全**：所有 Token 写操作必须在 Workers 后端二次校验；任何时候不得仅靠前端隐藏按钮控制权限。
- **限额**：.docx/.pdf ≤ 20MB，图片 ≤ 5MB；自动保存防抖 ≥ 2s，保护 D1 额度。
- **范围纪律**：v1.0 不做 .docx/.pdf 在线编辑、不做服务端无头浏览器导出、不做企业级 RBAC、不自建数据库（PRD 第 2 节）。
- **依赖顺序**：Step 0 → M1 → M2 → M3 严格串行；P1 可在 M2 完成后并行启动；Phase 2 独立评估。
