# EdgePad

> 基于 Cloudflare Serverless 生态的轻量化、零自建服务器、移动端友好的在线协作文档空间。

[![Live](https://img.shields.io/badge/live-pad.yeeook.com-brightgreen)](https://pad.yeeook.com)
[![Deploy](https://img.shields.io/badge/deploy-Cloudflare%20Workers-F38020?logo=cloudflare&logoColor=white)](https://github.com/okguo/EdgePad)

## ✨ 特性

- **📝 Markdown / TXT 协作编辑**：基于 Tiptap 编辑器，支持标题、列表、代码块、表格、引用等常用排版，编辑器内可直接修改标题，移动端光标与中文输入法兼容性佳
- **🌙 亮/暗主题**：全站明暗模式，默认跟随系统，手动切换并持久化
- **🗂 知识库分组**：平铺一层的“库”（类似语雀知识库）组织文档，可未分组；库仅用于分组，分享仍按文档级双链接
- **👀 Word / PDF 只读预览**：`docx-preview` + `PDF.js` 纯前端渲染，无需服务端转换，支持原文件下载
- **📄 导出多格式**：导出菜单可选 PDF（浏览器打印）、Word（.doc，HTML 兼容格式）、TXT（Markdown 源码），全部纯前端零后端成本
- **🔗 双链接权限**：每篇文档独立的只读 / 编辑分享链接，权限可在只读⇄读写间切换（URL 不变），支持吊销、重置、过期时间与 2-4 位数字访问密码（未设即完全开放），写入权限服务端二次校验
- **📱 移动端友好**：工具栏横向滚动/折叠，适配 iOS Safari 与 Android Chrome 虚拟键盘视口
- **📊 用量统计**：侧边栏展示请求 / D1 / R2 的免费额度与已用量（Cloudflare 官方 API，进度条预警）
- **💰 零成本起步**：全站托管于 Cloudflare 免费生态（Workers + D1 + R2），无需自建服务器

## 🏗 技术架构

```
┌─────────────────────────────────────────────────┐
│        pad.yeeook.com（Cloudflare 自定义域）      │
├─────────────────────────────────────────────────┤
│   Cloudflare Worker（Hono）                       │
│   ├─ /api/*  → API 路由 + Token 鉴权              │
│   └─ 其余     → Workers Static Assets（SPA 前端）  │
│        ├──────────┬───────────────┐               │
│        D1          R2              web/dist       │
│      元数据/权限   原文件/图片/快照   Vue 3 + Vite  │
└─────────────────────────────────────────────────┘
```

| 层面 | 选型 | 说明 |
| --- | --- | --- |
| 代码组织 | Monorepo（`web/` + `worker/`） | 前后端单仓演进 |
| 前端 | Vue 3 + Vite + TailwindCSS | Workers Static Assets 静态托管 |
| 编辑器 | Tiptap | Markdown 快捷键、移动端兼容 |
| 文件预览 | docx-preview + PDF.js | 纯前端渲染，零转换成本 |
| 后端 | Cloudflare Workers（Hono） | 边缘 API 与鉴权 |
| 数据库 | Cloudflare D1（SQLite） | 文档元数据与分享权限 |
| 存储 | Cloudflare R2 | 原文件、图片附件、历史快照 |
| 协同 | 乐观锁（version）→ Yjs + Durable Objects | 两阶段演进，先零成本起步 |

## 📁 项目结构

```
EdgePad/
├── web/                    # 前端（Vue 3 + Vite + TailwindCSS）
├── worker/                 # 后端 API（Cloudflare Workers）
│   └── migrations/         # D1 数据库迁移
├── Requirement.md          # 产品需求文档（PRD v1.0）
├── goal-and-requirements.md# 目标与需求规格
└── Implementation-Plan.md  # 分步实施计划
```

## 🚀 部署

### 架构说明

单 Worker 全栈部署：`/api/*` 由 Hono 处理，其余路径由 Workers Static Assets 托管 `web/dist` 前端产物（SPA 回退 `index.html`），前后端同域零 CORS。

### 本地开发

```bash
# 1. 安装依赖（Node.js ≥ 20）
npm install

# 2.（可选）配置本地管理密钥；不配置时使用默认值 122333
cp worker/.dev.vars.example worker/.dev.vars

# 3. 应用本地数据库迁移
npm run db:migrate:local

# 4. 同时拉起前端 (5173) 与 Worker (8787)
npm run dev
```

打开 http://localhost:5173 ，输入管理密钥进入管理后台。

### 生产部署（Cloudflare）

```bash
# 0. 登录 Cloudflare
npx wrangler login

# 1. 创建 D1 与 R2（将返回的 database_id 写入 worker/wrangler.toml）
npx wrangler d1 create edgepad-db
npx wrangler r2 bucket create edgepad-files

# 2. 应用远程迁移
npm run db:migrate:remote

# 3.（可选）设置生产管理密钥；不设置时使用默认值 122333
npx wrangler secret put ADMIN_SECRET

# 3.5（可选）配置用量统计 API Token（权限：Account Analytics Read + D1 Read）
npx wrangler secret put CF_API_TOKEN

# 4. 构建前端并部署（Worker + 静态资产）
npm run build
npm run deploy -w worker
```

### 自定义域名

`worker/wrangler.toml` 中已配置路由（示例为线上实例）：

```toml
routes = [{ pattern = "pad.yeeook.com/*", zone_name = "yeeook.com" }]
```

改为你的域名即可（域名需托管在 Cloudflare）；不配路由时可通过 `edgepad-api.<你的子域>.workers.dev` 访问。

> 历史说明：本项目最初规划部署在 Cloudflare Pages，因账户级 Pages 限制改用 Workers Static Assets——等效且天然同域。

## 🗄 数据模型（D1）

- **`documents`**：文档主表（标题、类型、正文/R2 key、所属库 `space_id`、乐观锁 `version`、软删除标记）
- **`spaces`**：库表（平铺一层分组，删除库时文档自动移入未分组）
- **`shares`**：分享与权限表（`read_token` / `edit_token`、过期时间、吊销标记）
- **`snapshots`**：历史快照表（P1，版本号 + R2 快照键）

## 🔌 核心 API

| 类型 | 接口 | 说明 |
| --- | --- | --- |
| 管理端 | `GET /api/docs` | 文档列表（按类型/库筛选） |
| 管理端 | `POST /api/docs` | 新建 md/txt 文档，自动生成分享 Token |
| 管理端 | `PATCH /api/docs/:id` | 重命名 / 移动所属库 |
| 管理端 | `GET/POST/PATCH/DELETE /api/spaces` | 库（知识库）管理，删除时文档移入未分组 |
| 管理端 | `POST /api/docs/upload` | 上传 .docx/.pdf（≤ 20MB）至 R2 |
| 管理端 | `DELETE /api/docs/:id` | 软删除 / 彻底删除 |
| 管理端 | `POST /api/docs/:id/share/reset` | 分享管理：重置 / 吊销 / 恢复 / 过期 / 访问密码 / 权限切换 |
| 管理端 | `GET /api/stats` | 用量统计（Cloudflare 官方 API，需 `CF_API_TOKEN`） |
| 协作端 | `GET /api/public/docs/:id?token=xxx` | 校验 Token，返回文档与权限模式 |
| 协作端 | `PUT /api/public/docs/:id?token=xxx` | 保存（乐观锁，冲突返回 409） |
| 协作端 | `GET /api/public/files/:id?token=xxx` | 流式代理 R2 文件（支持下载） |

## 🗺 里程碑规划

- [x] **Step 0**：工程脚手架（Monorepo + Wrangler + D1/R2 资源）✅ 已完成
- [x] **M1**：骨架跑通 —— D1 建表、CRUD API、Tiptap 编辑器、乐观锁自动保存 ✅ 已完成（含迭代需求：库/知识库分组）
- [x] **M2**：权限与预览 —— 双 Token 分享鉴权、访问密码、.docx/.pdf 只读预览与下载 ✅ 已完成
- [x] **M3**：导出与上线 —— 移动端适配、`@media print` 导出 PDF、Workers Static Assets 上线 ✅ [pad.yeeook.com](https://pad.yeeook.com)
- [ ] **P1**：历史快照 —— R2 快照写入与版本回退
- [ ] **Phase 2**：实时协同 —— Yjs + Durable Objects 毫秒级多人光标

> 详细步骤与验收标准见 [Implementation-Plan.md](./Implementation-Plan.md)

## 🚫 非目标（v1.0）

1. 不支持 .docx / .pdf 的在线双向编辑、批注或格式修订
2. 不使用服务端无头浏览器（如 Puppeteer）生成 PDF
3. 不构建企业级多租户、组织架构与 RBAC 审批流
4. 不自建独立 VPS 或持久化关系型数据库实例

## 📖 文档

| 文档 | 说明 |
| --- | --- |
| [Requirement.md](./Requirement.md) | 完整产品需求文档（PRD v1.0） |
| [goal-and-requirements.md](./goal-and-requirements.md) | 目标与需求规格 |
| [Implementation-Plan.md](./Implementation-Plan.md) | 分步实施计划与验收标准 |

## 📄 License

[MIT](./LICENSE)
