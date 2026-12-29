---
id: edgepad-goal-and-requirements
type: goal-and-requirements
title: EdgePad 目标与需求
status: active
---

# EdgePad

基于 Cloudflare Serverless 生态的轻量化、零自建服务器、移动端友好的在线协作文档空间。

## Overview

EdgePad 是托管在 Cloudflare 自定义域名上的在线文档空间：支持 Markdown / TXT 多人协作编辑与导出
PDF，支持 Word (.docx) / PDF (.pdf) 的只读预览与下载，并通过双链接机制实现轻量读写权限控制。
全程零自建服务器，前端跑在 Cloudflare Pages，后端跑在 Workers + D1 + R2。

## Problem Statement

个人开发者与小团队想快速分享和协作编辑文档时，现有方案要么需要自建服务器与数
据库（维护成本高），要么依赖重型 SaaS（成本与绑定度高）。缺一个部署在边缘、开箱即用、移动端
可用的轻量协作文档工具。

## Target Users


- 个人开发者 / 技术博主：需要一个自己域名下的文档分享与协作空间。
- 小团队 / 临时协作小组：需要通过链接快速分发"可编辑"或"只读"文档，无需注册账号体系。

## Jobs to Be Done

- 当我有一段 Markdown/文本内容时，我想快速新建文档并生成链接，以便他人无需注册即可查看或协作。
- 当我收到一份 .docx / .pdf 文件时，我想上传后得到一个在线预览链接，以便对方直接在浏览器阅读或下载。
- 当多人同时编辑同一文档时，我想让修改安全保存并发现冲突，以便不丢失任何人的内容。
- 当我在手机上时，我想照样顺畅地阅读与编辑文档，以便不被桌面环境绑住。
- 当文档定稿后，我想导出为排版良好的 PDF，以便对外分发。

## Key User Story

管理员在文档列表新建一篇 Markdown 文档，把编辑链接发给协作者、只读链接发给
读者。协作者在手机上打开链接即可编辑，内容自动保存；读者打开只读链接看到排版好的正文，并可一
键导出 PDF。

## Goals

- 单文档从新建到分享出可用链接不超过 1 分钟。
- Markdown/TXT 编辑在停止输入约 2 秒后自动保存；并发冲突以 409 提示并可恢复（刷新拉取 / 另存副本）。
- .docx / .pdf 上传后无需转换即可在线预览与下载。
- 移动端（iOS Safari / Android Chrome）完成阅读、编辑、导出全流程。
- 全站零自建服务器运行，全部托管于 Cloudflare 生态。

## Non-Goals

1. 不支持 .docx / .pdf 的在线双向编辑、批注或格式修订。
2. 不使用服务端无头浏览器（如 Puppeteer）生成 PDF。
3. 不构建企业级多租户、组织架构与 RBAC 审批流。
4. 不自建独立 VPS 或持久化关系型数据库实例。

## Success Conditions

- 管理员可完成文档新建、上传、删除、分享链接管理全流程。
- 持有编辑链接的用户可编辑保存；只读链接的任何写入被服务端拒绝（403）。
- 编辑器具备标题、列表、代码块、表格、引用等常用排版能力。
- 打印视图仅保留正文，代码块/表格/图片不被分页截断。
- 历史快照可在误操作后回退版本（见 Capabilities）。

## Capabilities

- **文档管理**：新建/重命名/软删除/彻底删除 Markdown 与 TXT 文档；上传 .docx / .pdf 至 R2 并记录元数据。
- **库（知识库）分组**：平铺一层的库（不嵌套）对文档分组；文档可不属于任何库（未分组）；删除库时文档自动移入未分组而非删除；库不参与分享权限，分享仍按文档级双链接。
- **Markdown/TXT 编辑**：Tiptap 编辑器，支持常用排版；粘贴/上传图片至 R2 并自动插入链接。
- **保存与冲突处理**：手动保存 + 防抖自动保存；基于 version 字段的乐观锁，冲突时提示刷新拉取或另存副本。
- **只读预览**：.docx 经 docx-preview 渲染；.pdf 经 PDF.js 分页渲染，支持移动端缩放翻页；均提供原文件下载。
- **导出多格式**：浏览器 window.print() + @media print 导出 PDF（隐藏导航/工具栏，仅留正文）；HTML 兼容 `.doc` 导出 Word；Markdown 源码导出 TXT，全部纯前端零后端成本。
- **双链接权限**：每篇文档独立只读 Token 与编辑 Token，权限可在只读⇄读写间切换（URL 不变）；支持吊销、重置、过期时间与 2-4 位数字访问密码（哈希存储、只设不看，未设即完全开放）；写入权限在服务端二次校验。
- **管理端鉴权**：文档管理与上传接口受 Cloudflare Access 或 Admin Secret 保护（`ADMIN_SECRET` 未配置时内置默认值 `122333`）。
- **用量统计**：管理端展示请求/D1/R2 的免费额度与已用量（Cloudflare 官方 API，配置 `CF_API_TOKEN` 后启用）。
- **历史快照**：大改或定时保存时将版本快照写入 R2 并在 D1 记录，支持版本回退。

## Non-Functional Requirements

- 安全性：所有基于 Token 的写操作必须在 Workers 后端校验，禁止仅靠前端隐藏按钮。
- 成本与限额：单次 .docx/.pdf 上传 ≤ 20MB，图片 ≤ 5MB；自动保存防抖 ≥ 2s 以保护 D1 额度。
- 域名与 HTTPS：全站经 Cloudflare 自定义域名提供服务；Workers 与 Pages 同域或严格 CORS 白名单。

## Technology

| Aspect | Choice | Rationale |
| --- | --- | --- |
| 代码组织 | Monorepo（`web/` + `worker/`） | 前后端单仓演进 |
| 前端 | Vue 3 + Vite + TailwindCSS（Workers Static Assets 托管） | 轻量、移动端友好，与 API 同域零 CORS |
| 编辑器 | Tiptap | 原生 Markdown 快捷键，移动端光标与中文输入法兼容性好 |
| 文件预览 | docx-preview + PDF.js | 纯前端渲染，零后端成本 |
| PDF 导出 | window.print() + @media print | 零后端成本，文字可选中 |
| 后端 | Cloudflare Workers | 边缘 API 网关与鉴权 |
| 元数据/权限 | Cloudflare D1（SQLite） | 零运维边缘数据库 |
| 文件/快照存储 | Cloudflare R2 | 原文件、图片附件与历史快照 |
| 协同层 | Workers + D1 乐观锁（version） | 零成本起步；架构不得妨碍日后升级到 Yjs + Durable Objects |
