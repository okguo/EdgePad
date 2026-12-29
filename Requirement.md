# EdgePad 项目需求文档（PRD v1.0）

## 1. 项目概述

* **项目名称**：EdgePad
* **核心定位**：基于 Cloudflare Serverless 生态构建的轻量化、零自建服务器、移动端友好的在线协作文档空间。
* **核心目标**：依托托管在 Cloudflare 的自定义域名，实现 **Markdown / TXT 多人协作编辑与导出 PDF**，并对 **Word (`.docx`) / PDF (`.pdf`) 提供只读预览与下载**，同时通过双链接机制实现轻量读写权限控制。

## 2. 边界与非目标（Non-Goals）

为避免过度设计导致返工，v1.0 明确**不做**以下内容：

1. 不支持 `.docx` 和 `.pdf` 的在线双向编辑、批注或格式修订。
2. 不使用服务端无头浏览器（如 Puppeteer）生成 PDF。
3. 不构建复杂的企业级多租户、组织架构与 RBAC 审批流。
4. 不自建独立 VPS 或持久化关系型数据库实例。

## 3. 技术架构与选型

* **代码组织**：Monorepo 单仓结构（`web/` 前端 + `worker/` 后端 API）。
* **前端（Workers Static Assets 托管）**：
* 核心框架：Vue 3 + Vite + TailwindCSS（绑定自定义域名 `pad.yourdomain.com`，构建产物由 Worker 静态托管，与 API 天然同域）。
* 编辑器：`Tiptap`（原生支持 Markdown 快捷键、移动端光标与中文输入法兼容性佳）。
* 文件预览：`docx-preview`（纯前端渲染 `.docx`）+ `PDF.js`（纯前端渲染 `.pdf`）。
* PDF 导出：浏览器原生 `window.print()` + 专用 `@media print` 样式表（零后端成本、文字可选中）。


* **后端与存储（Cloudflare Ecosystem）**：
* API 网关与鉴权：**Cloudflare Workers**。
* 元数据与权限存储：**Cloudflare D1**（SQLite 边缘数据库）。
* 原文件与附件存储：**Cloudflare R2**（存 `.docx`、`.pdf` 原文件、图片附件及历史快照）。
* 协同层（两阶段演进）：
* **Phase 1（MVP 零成本）**：Workers + D1 乐观锁（`version` 字段校验）+ 自动保存/失焦同步。
* **Phase 2（增强）**：接入 `Yjs` + **Cloudflare Durable Objects** 实现毫秒级多人实时光标与无冲突合并。





## 4. 功能需求清单

### 4.1 文档管理与附件上传（P0）

* **新建/管理**：支持新建 Markdown (`.md`)、纯文本 (`.txt`) 文档；支持重命名、逻辑删除/彻底删除。
* **库（知识库）分组**：支持创建平铺一层的“库”（类似语雀知识库，仅一层、不嵌套）对文档进行分组；文档可不属于任何库（未分组）；删除库时库内文档自动移入未分组（不删除文档）。库仅用于分组管理，不参与分享权限（分享仍按文档级双链接）。
* **文件上传**：支持上传 `.docx` 和 `.pdf` 文件至 R2，并在 D1 记录文件元数据与存储路径。
* **图片支持**：Markdown 编辑支持粘贴/上传图片至 R2，并自动插入访问链接。

### 4.2 在线编辑与协同（P0）

* **编辑体验**：支持实时编辑 Markdown/TXT，具备标题、列表、代码块、表格、引用等常用排版能力；编辑器内可直接修改文档标题（随内容一同保存）。
* **移动端适配**：顶部/底部工具栏支持横向滚动或折叠，兼容 iOS Safari 与 Android Chrome 虚拟键盘弹出时的视口缩放。
* **主题**：全站支持亮色/暗色模式，默认跟随系统，可手动切换并持久化。
* **保存与冲突处理（Phase 1）**：支持手动保存、防抖自动保存（如停止输入 2 秒后）；提交时携带 `version`，若服务端版本已更新则弹出冲突提示，支持“刷新拉取最新”或“另存为副本”。

### 4.3 只读预览与下载（P0）

* **`.docx` 预览**：前端拉取 R2 文件流并通过 `docx-preview` 渲染段落、表格与基础样式，提供原文件下载按钮。
* **`.pdf` 预览**：前端通过 `PDF.js` 分页渲染，支持移动端双指缩放与翻页，提供原文件下载按钮。

### 4.4 导出（PDF / Word / TXT）（P0）

* 在 Markdown/TXT 的编辑视图或只读视图中，点击“导出”可选 PDF、Word、TXT 三种格式。
* **PDF**：触发浏览器 `window.print()`；通过 `@media print` 隐藏导航栏、工具栏、侧边栏，仅保留正文区域；针对代码块、表格、图片设置 `break-inside: avoid`，防止分页截断。
* **Word（.doc）**：前端将渲染内容包装为 HTML 兼容的 `.doc`（UTF-8 BOM + Office 命名空间）直接下载，Word/WPS 可打开；零后端成本。
* **TXT**：下载 Markdown 源码 / 纯文本（`text/plain`，含 BOM）。

### 4.5 权限与双链接分享（P0）

* **双 Token 机制**：每篇文档可生成两条独立分享链接（默认一条只读、一条读写）：
* 只读链接：`?mode=view&token={read_token}`（隐藏编辑工具栏，编辑器置为只读；服务端拒绝任何写入请求并返回 `403`）。
* 编辑链接：`?mode=edit&token={edit_token}`（允许进入编辑与保存）。


* **链接权限可切换**：管理员可随时将任一已发出链接在只读⇄读写间切换（`read_can_edit` / `edit_can_edit`），切换立即生效且链接 URL 不变，接收端无需重新获取。
* **访问密码**：文档可选设 2-4 位数字访问密码；设置后访问任一种链接均需输入密码（密码哈希存储，只设不看），未设置即完全开放。密码同时保护文档读写、文件流与图片等全部公共端点。
* **链接管理**：管理员可随时吊销（`revoked = 1`）、恢复、重置 Token 或设置链接过期时间（`expires_at`）。
* **管理端鉴权**：文档列表、新建、删除及上传接口受管理员鉴权保护（推荐前端与接口层接入 Cloudflare Access，或使用环境变量配置的 Admin Secret，`ADMIN_SECRET` 未配置时使用内置默认值 `122333`）。

### 4.6 历史快照（P1）

* 在文档大改或定时保存时，将历史版本内容写入 R2 快照目录并在 D1 记录，支持误操作后的版本回退。

### 4.7 用量统计（管理端）

* 管理后台侧边栏展示 Cloudflare 官方用量：请求数（今日）、D1 存储与行读/写（今日）、R2 存储与对象数，并对照免费额度显示进度。
* 数据来自 Cloudflare GraphQL Analytics API 与 D1 REST API；需配置只读 API Token（`CF_API_TOKEN`，权限 Account Analytics Read + D1 Read），未配置时仅显示配置指引。

## 5. 数据模型设计（Cloudflare D1）

### 5.1 `documents`（文档主表）

| 字段名 | 类型 | 说明 |
| --- | --- | --- |
| `id` | TEXT (PK) | 文档唯一 ID（UUID / NanoID） |
| `title` | TEXT | 文档标题 |
| `doc_type` | TEXT | 文档类型：`md` / `txt` / `docx` / `pdf` |
| `content` | TEXT | 小体积 `md`/`txt` 正文（或留空改存 `r2_key`） |
| `r2_key` | TEXT | `.docx`/`.pdf` 或大文本在 R2 中的对象键 |
| `version` | INTEGER | 乐观锁版本号，初始为 1，每次更新 +1 |
| `is_deleted` | INTEGER | 软删除标记（0 正常 / 1 已删除） |
| `created_at` | INTEGER | 创建时间戳（毫秒） |
| `updated_at` | INTEGER | 最后更新时间戳（毫秒） |

### 5.2 `spaces`（库表）

| 字段名 | 类型 | 说明 |
| --- | --- | --- |
| `id` | TEXT (PK) | 库唯一 ID |
| `name` | TEXT | 库名称 |
| `created_at` | INTEGER | 创建时间戳（毫秒） |
| `updated_at` | INTEGER | 最后更新时间戳（毫秒） |

> `documents` 表新增 `space_id`（TEXT，可空，FK → `spaces.id`）：文档所属库，`NULL` 表示未分组。

### 5.3 `shares`（分享与权限表）

| 字段名 | 类型 | 说明 |
| --- | --- | --- |
| `id` | TEXT (PK) | 记录 ID |
| `doc_id` | TEXT (FK) | 关联 `documents.id` |
| `read_token` | TEXT (UNIQUE) | 只读访问 Token |
| `edit_token` | TEXT (UNIQUE) | 读写访问 Token |
| `expires_at` | INTEGER | 过期时间戳（NULL 表示永久） |
| `revoked` | INTEGER | 是否已吊销（0 有效 / 1 失效） |
| `password_hash` | TEXT | 访问密码哈希（SHA-256，NULL 表示完全开放） |
| `read_can_edit` | INTEGER | 链接 A（read_token）是否可编辑（0 只读 / 1 读写） |
| `edit_can_edit` | INTEGER | 链接 B（edit_token）是否可编辑（0 只读 / 1 读写） |
| `created_at` | INTEGER | 创建时间 |

### 5.4 `snapshots`（历史快照表，P1）

| 字段名 | 类型 | 说明 |
| --- | --- | --- |
| `id` | TEXT (PK) | 快照 ID |
| `doc_id` | TEXT (FK) | 关联 `documents.id` |
| `version` | INTEGER | 对应的文档版本号 |
| `r2_key` | TEXT | 快照正文在 R2 中的对象键 |
| `created_at` | INTEGER | 快照生成时间 |

## 6. 核心 API 接口契约（Workers）

* **管理端接口（需 Admin 鉴权）**：
* `GET /api/docs`：获取文档列表（支持按类型 `type`、按库 `space_id` 筛选，`space_id=none` 表示未分组）。
* `POST /api/docs`：新建 `md` / `txt` 文档（可选 `space_id` 指定所属库），自动生成默认分享 Token。
* `PATCH /api/docs/:id`：重命名或移动所属库（`space_id` 为 `null` 时移出到未分组）。
* `GET /api/spaces`：获取库列表（含各库文档数）。
* `POST /api/spaces` / `PATCH /api/spaces/:id`：新建 / 重命名库。
* `DELETE /api/spaces/:id`：删除库，库内文档自动移入未分组。
* `POST /api/docs/upload`：上传 `.docx` / `.pdf` 至 R2 并创建记录（可选 `space_id`）。
* `DELETE /api/docs/:id`：软删除或彻底删除文档及关联 R2 文件。
* `POST /api/docs/:id/share/reset`：分享管理（`action`：`reset` 重置双 Token / `revoke` 吊销 / `unrevoke` 恢复 / `expire` 设置过期 / `password` 设置或取消 2-4 位数字访问密码 / `mode` 切换链接只读⇄读写权限）。


* **协作与访问接口（需携带 `token` 校验；文档设有访问密码时需同时携带 `password`）**：
* `GET /api/public/docs/:id?token=xxx`：校验 Token 有效性，返回文档元数据、正文及当前权限模式（`view` / `edit`）。
* `PUT /api/public/docs/:id?token=xxx`：仅校验 `edit_token`；比对请求体 `version` 与数据库 `version`，一致则更新并自增版本号，不一致返回 `409 Conflict`。
* `GET /api/public/files/:id?token=xxx`：校验 Token 后流式代理输出 R2 中的 `.docx` / `.pdf` 文件（支持 `download=1` 触发附件下载）。



## 7. 非功能性需求与护栏

* **安全性**：所有基于 Token 的写操作必须在 Workers 后端二次校验，禁止仅靠前端隐藏按钮控制权限。
* **成本与限额**：
* 单次上传附件（`.docx` / `.pdf`）大小上限建议设为 **20MB**，图片上限 **5MB**。
* 前端自动保存需加防抖（Debounce ≥ 2s），避免高频无效写入消耗 D1 额度。


* **域名与 HTTPS**：全站通过 Cloudflare 自定义域名提供服务；前端静态资产由 Workers Static Assets 托管，与 API 同域（`domain/api/*` 由 Hono 处理，其余路径回退 SPA），无 CORS 问题。

## 8. 里程碑规划（MVP）

1. **M1（骨架跑通）**：完成 `worker/` 的 D1 建表与 CRUD、`web/` 基础路由与 Tiptap 编辑器接入，跑通单人新建与保存 Markdown/TXT。
2. **M2（权限与预览）**：落地双 Token 分享链接鉴权，接入 `docx-preview` 与 `PDF.js` 实现只读预览与下载。
3. **M3（导出与上线）**：完善移动端响应式工具栏与 `@media print` 导出 PDF 样式，部署至 Cloudflare Workers（Static Assets 托管前端）并绑定自定义域名。