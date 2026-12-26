---
title: "AI 助手哒哒上线"
published: 2026-12-26
updated: 2026-12-26
description: "在博客顶部导航新增独立隔离的 AI 对话与生图工作区「哒哒」（/dada/），基于 Cloudflare Workers + KV 与 HTTP/2 校园隧道实现校内算力与 OpenAI 云端模型的双上游共存。"
author: XUDA
image: /media/dada-ai-chat-launch/cover.jpg
category: 工程笔记
tags:
  - 站点更新
  - Cloudflare Workers
  - AI
  - Astro
draft: false
---

博客顶部胶囊导航栏「番剧」右侧新增了一个入口：**「哒哒」（`/dada/`）**——一个深色毛玻璃风格的在线 AI 对话与文生图工作区，不依赖独立后端服务器，也未改动站内原有文章、相册与实验室模块。

> [!TIP]
> **[立即进入「哒哒」体验 →](/dada/)**
>
> 访客每个 IP 每日可免费使用 **15 次**，北京时间零点重置。在「额度管理」中启用有效密钥后，**校内 DeepSeek 不限每日次数，不扣余额**，即使余额为零也能使用。每分钟的防刷限制仍然生效。
>
> 使用美元密钥时，GLM 仍占用每日免费次数，OpenAI 模型按用量扣费，上游未返回用量时按估算结算。人民币密钥在其他模型上沿用原计费方式。

下面简单记录一下这次功能的设计边界、双上游架构以及联调时踩过的几个实际问题。

---

## 一、前端隔离与无刷新路由兼容

哒哒通过 `src/config/navBarConfig.ts` 加入博客导航。聊天页的样式独立生效，Excel 解析器仅在添加表格时加载。

- **无缝兼容 Swup**：`/dada/` 页面直接在 `<MainGridLayout>` 内挂载 Astro Svelte 5 岛屿组件 `<DadaChat client:load />`（与站点原有交互页面一致）。从站内任意页面点击进入或切回「番剧」「主页」时，都由 Swup 自动接管水合与卸载，不会丢失初始化脚本，也不会重复绑定事件。
- **样式严格作用域化**：侧栏与主工作区统一使用 `.dada-*` 前缀和 Svelte scoped 样式；隐藏页脚、锁定视口高度等布局规则全部限制在 `:has(.dada-root)` 下，只在访问 `/dada/` 时生效。
- **附件与本地会话**　历史会话保存在本机浏览器。点加号可添加文本、图片、PPT、DOCX 和 Excel 工作簿（XLSX、XLS）。发送前可以点开附件检查提取的内容。发送时，所选模型会收到近期对话、本次添加的图片和文档提取出的文字。
- **代码与运行结果**　完整的 Python 和 HTML 代码块会在浏览器中隔离运行。默认展示结果，左上角可以切换到代码。点击绘图能查看原始尺寸并保存，网页可在新窗口预览。实际生成的文件列在回复末尾，离开页面前请下载需要保留的文件。
- **文生图卡片与容量保护**：选中生图模型后，对话流会直接渲染圆角 WebP 图片卡片（支持点击全屏放大预览与下载）。若多张 Base64 图片接近浏览器存储上限，保存逻辑会从最旧会话起自动剥离图片以保住文字记录。

---

## 二、零服务器双上游架构（Cloudflare Workers + HTTP/2 隧道）

为了同时隐藏 API Key、利用校内算力，并保证外网访客全天候可用，后端采用了独立于博客构建流程的 Cloudflare Workers 代理（`dada-proxy`）与双上游分流方案：

```mermaid
flowchart LR
  Browser["浏览器 /dada/"] --> Worker["Cloudflare Worker (dada-proxy)"]
  Worker --> Rate["Isolate 内存滑动窗口限流"]
  Worker --> KV["Cloudflare KV (DADA_KV)"]
  Worker --> Tunnel["Cloudflare Tunnel (HTTP/2)"]
  Tunnel --> XMU["校内模型 API (DeepSeek V4.1 / GLM)"]
  Worker --> OpenAI["OpenAI 官方 API (GPT-5/6 / Image 2.6)"]
```

目前下拉菜单动态读取后端 `/api/balance` 下发的 **10 个模型**，后续增删模型无需重新构建前端站点：

| 上游通道 | 模型名称 | 模型 ID | 说明 |
| :--- | :--- | :--- | :--- |
| 校内隧道 | DeepSeek V4.1 Flash (厦大) | `deepseek-v4.1-flash` | 默认模型，支持流式思考过程 |
| 校内隧道 | GLM (厦大) | `local` | 校内本地部署模型 |
| OpenAI 云端 | GPT-5.4 mini | `gpt-5.4-mini` | 轻量快速，24 小时在线 |
| OpenAI 云端 | GPT-5.4 nano | `gpt-5.4-nano` | 低成本快速问答 |
| OpenAI 云端 | GPT-5.4 | `gpt-5.4` | 通用主力对话 |
| OpenAI 云端 | GPT-5.5 | `gpt-5.5` | 增强推理与写作 |
| OpenAI 云端 | GPT-6.2 Sol | `gpt-6.2-sol` | 高性能推理与长文 |
| OpenAI 云端 | GPT-6.3 Astra | `gpt-6.3-astra` | 旗舰对话模型 |
| OpenAI 云端 | GPT-Image 2.6 (生图) | `gpt-image-2.6-sunburst` | 文生图，输出 `1024×1024` WebP |
| OpenAI 云端 | GPT-4.1 mini | `gpt-4.1-mini` | 稳定兼容对话 |

> [!NOTE]
> 校内模型走本机 `cloudflared` 隧道，仅在实验室/校内电脑开机并接入校园网时在线；若隧道暂时离线，接口会返回明确的中文提示，切换到任意云端 GPT 模型即可继续对话。

---

## 三、配额保护与联调踩坑记录

实际部署并在浏览器跑完整链路测试后，顺手处理了几个比较典型的问题：

1. **保护 KV 免费版写入额度**：Cloudflare KV 免费版每日仅 1,000 次写入。因此单分钟防连刷限流全部放在 Worker Isolate 内存滑动窗口中执行，拦截请求不消耗 KV 写入；KV 只在有效对话结算和密钥管理操作时写入。
2. **GPT-5 / 6 参数与生图协议适配**：OpenAI 较新的对话模型拒绝 `max_tokens` 参数，Worker 端已自动切换为 `max_completion_tokens`（并保留 `400` 自动降级重试）；`gpt-image-*` 模型则自动分流到 `/v1/images/generations`，通过 SSE 先推进度状态、再返回压缩后的 WebP 数据，失败不扣费。
3. **流结束后的额度刷新竞态**：最初通过异步 `ctx.waitUntil` 写回 KV，导致前端在流刚结束时查询 `/api/balance` 容易读到旧次数。改为在流关闭前等待 KV 写入完成（客户端中途断开 `cancel` 时仍兜底结算），并配合前端乐观更新，确保回复结束瞬间角标就准确扣减。
4. **内联 `!important` 导致的视口偏移**：博客全局脚本会在 `.main-layout-container` 上设置内联 `top: 5.5rem !important`，实测把聊天页底部约 `88px` 顶出视口外。最终让 `.dada-root` 自身采用 `position: fixed; inset: 0; height: 100dvh;` 并清除祖先的 `transform` / `contain` / `filter`，彻底消除偏移，同时补上了代码块暗色细滚动条样式。
5. **校园网 QUIC 超时**：默认 UDP QUIC 协议在校园网环境下容易超时掉线，将 `cloudflared` 切换为 `--protocol http2`（走 TCP 443）后，双路边缘连接稳定注册并保持长连。

---

## 四、小结

现在打开 [「哒哒」](/dada/) 就可以直接聊天、推导公式、写代码或生成图片，也可以在手机端通过抽屉式侧栏管理历史会话。如果你手头有站长发放的测试密钥，点输入框加号旁的圆环，输入密钥并点「启用」，还能实时查看总额度、已用金额和剩余金额。后续如果接入更多模型或调整交互细节，会再在这里补充记录。
