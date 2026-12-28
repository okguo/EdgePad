# EdgePad

> 基于 Cloudflare Serverless 生态的轻量化、零自建服务器、移动端友好的在线协作文档空间。

[![Deploy](https://img.shields.io/badge/deploy-Cloudflare%20Pages%20%2B%20Workers-F38020?logo=cloudflare&logoColor=white)](https://github.com/okguo/EdgePad)
[![Status](https://img.shields.io/badge/status-M1%20已%E5%AE%8C%E6%88%90-brightgreen)](#%E9%87%8C%E7%A8%8B%E7%A2%91%E8%A7%84%E5%88%92)

## ✨ 特性

- **📝 Markdown / TXT 协作编辑**：基于 Tiptap 编辑器，支持标题、列表、代码块、表格、引用等常用排版，移动端光标与中文输入法兼容性佳
- **🗂 知识库分组**：平铺一层的“库”（类似语雀知识库）组织文档，可未分组；库仅用于分组，分享仍按文档级双链接
- **👀 Word / PDF 只读预览**：`docx-preview` + `PDF.js` 纯前端渲染，无需服务端转换，支持原文件下载
- **📄 导出 PDF**：浏览器原生 `window.print()` + 专用 `@media print` 样式，零后端成本、文字可选中
- **🔗 双链接权限**：每篇文档独立的只读 / 编辑分享链接，支持吊销、重置、过期时间与 2-4 位数字访问密码（未设即完全开放），写入权限服务端二次校验
- **📱 移动端友好**：工具栏横向滚动/折叠，适配 iOS Safari 与 Android Chrome 虚拟键盘视口
- **💰 零成本起步**：全站托管于 Cloudflare 免费生态（Pages + Workers + D1 + R2），无需自建服务器

## 🏗 技术架构

```
┌─────────────────────────────────────────────────┐
│              Cloudflare 自定义域名                │
├──────────────────────┬──────────────────────────┤
│   web/ (Pages)        │   worker/ (Workers)      │
│   Vue 3 + Vite        │   API 网关 + Token 鉴权    │
│   TailwindCSS         │                          │
│   Tiptap 编辑器       ├──────────┬───────────────┤
│   docx-preview        │   D1      │   R2          │
│   PDF.js              │  元数据    │  原文件/图片   │
│                       │  权限      │  历史快照      │
└──────────────────────┴──────────┴───────────────┘
```

| 层面 | 选型 | 说明 |
| --- | --- | --- |
| 代码组织 | Monorepo（`web/` + `worker/`） | 前后端单仓演进 |
| 前端 | Vue 3 + Vite + TailwindCSS | 部署于 Cloudflare Pages |
| 编辑器 | Tiptap | Markdown 快捷键、移动端兼容 |
| 文件预览 | docx-preview + PDF.js | 纯前端渲染，零转换成本 |
| 后端 | Cloudflare Workers | 边缘 API 与鉴权 |
| 数据库 | Cloudflare D1（SQLite） | 文档元数据与分享权限 |
| 存储 | Cloudflare R2 | 原文件、图片附件、历史快照 |
| 协同 | 乐观锁（version）→ Yjs + Durable Objects | 两阶段演进，先零成本起步 |

## 📁 项目结构（规划）

```
EdgePad/
├── web/                    # 前端（Vue 3 + Vite + TailwindCSS）
├── worker/                 # 后端 API（Cloudflare Workers）
│   └── migrations/         # D1 数据库迁移
├── Requirement.md          # 产品需求文档（PRD v1.0）
├── goal-and-requirements.md# 目标与需求规格
└── Implementation-Plan.md  # 分步实施计划
```

## 🗄 数据模型（D1）

- **`documents`**：文档主表（标题、类型、正文/R2 key、所属库 `space_id`、乐观锁 `version`、软删除标记）
- **`spaces`**：库表（平铺一层分组，删除库时文档自动移入未分组）
- **`shares`**：分享与权限表（`read_token` / `edit_token`、过期时间、吊销标记）
- **`snapshots`**：历史快照表（P1，版本号 + R2 快照键）

## 🔌 核心 API（规划）

| 类型 | 接口 | 说明 |
| --- | --- | --- |
| 管理端 | `GET /api/docs` | 文档列表（按类型/库筛选） |
| 管理端 | `POST /api/docs` | 新建 md/txt 文档，自动生成分享 Token |
| 管理端 | `PATCH /api/docs/:id` | 重命名 / 移动所属库 |
| 管理端 | `GET/POST/PATCH/DELETE /api/spaces` | 库（知识库）管理，删除时文档移入未分组 |
| 管理端 | `POST /api/docs/upload` | 上传 .docx/.pdf（≤ 20MB）至 R2 |
| 管理端 | `DELETE /api/docs/:id` | 软删除 / 彻底删除 |
| 管理端 | `POST /api/docs/:id/share/reset` | 分享管理：重置 / 吊销 / 恢复 / 过期 / 访问密码 |
| 协作端 | `GET /api/public/docs/:id?token=xxx` | 校验 Token，返回文档与权限模式 |
| 协作端 | `PUT /api/public/docs/:id?token=xxx` | 保存（乐观锁，冲突返回 409） |
| 协作端 | `GET /api/public/files/:id?token=xxx` | 流式代理 R2 文件（支持下载） |

## 🗺 里程碑规划

- [x] **Step 0**：工程脚手架（Monorepo + Wrangler + D1/R2 资源）✅ 已完成
- [x] **M1**：骨架跑通 —— D1 建表、CRUD API、Tiptap 编辑器、乐观锁自动保存 ✅ 已完成（含迭代需求：库/知识库分组）
- [x] **M2**：权限与预览 —— 双 Token 分享鉴权、访问密码、.docx/.pdf 只读预览与下载 ✅ 已完成
- [ ] **M3**：导出与上线 —— 移动端适配、`@media print` 导出 PDF、自定义域名部署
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
