# 哒哒（/dada/）Cloudflare Workers 代理部署说明

本目录完全独立于 Astro 博客构建流程，不会影响 GitHub Pages 部署。

---

## 一、5 分钟部署步骤

### 1. 创建 KV 命名空间
1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Workers & Pages** → **KV** → **Create a namespace**。
2. 名称填 `DADA_KV`，创建后复制它的 **Namespace ID**。

### 2. 部署 Worker（两种方式任选其一）

#### 方式 A：CLI 部署（推荐）
```bash
cd cloudflare-worker
# 先编辑 wrangler.toml，把 DADA_KV 的 id 替换为上一步复制的 ID
npx wrangler login
npx wrangler secret put UPSTREAM_API_KEY   # 粘贴上游 LLM API Key（如 DeepSeek）
npx wrangler secret put ADMIN_SECRET       # 自定义一个强随机管理口令
npx wrangler deploy
```

#### 方式 B：Cloudflare 网页控制台粘贴部署
1. **Workers & Pages** → **Create** → **Create Worker**，名称填 `dada-proxy`，点击部署。
2. 点击 **Edit code**，将 `dada-proxy.js` 全部内容粘贴覆盖并点击 **Deploy**。
3. 进入 Worker **Settings** → **Bindings** → 添加 KV Namespace，变量名必须为 **`DADA_KV`**，选择刚才创建的命名空间。
4. 进入 **Settings** → **Variables and Secrets**，添加：
   - **Secret（加密）**：
     - `UPSTREAM_API_KEY`：你的上游模型 API Key
     - `ADMIN_SECRET`：管理接口口令（用来生成/充值密钥）
   - **Text（普通环境变量）**：参考 `wrangler.toml` 中的 `[vars]` 按需填写（`UPSTREAM_BASE_URL`、`ALLOWED_MODELS`、`FREE_DAILY_LIMIT` 等）。

> **提示**：你的博客自定义域名若是 `https://blog.87651818.xyz`，记得在环境变量中设置 `EXTRA_ALLOWED_ORIGINS = "https://blog.87651818.xyz"`（默认已放行 `https://nailong.top`、`https://xudaxmu-max.github.io` 和本地调试地址）。

### 3. 连接前端博客
打开 `src/components/dada/config.ts`，将顶部的 `WORKER_URL` 改为你部署后获得的地址（例如自定义域名 `https://dada-api.87651818.xyz`），或者在构建环境设置 `PUBLIC_DADA_WORKER_URL`。

> **中国大陆免 VPN 直连提示**：由于 `*.workers.dev` 在中国大陆常被 DNS 干扰阻断，建议在 `wrangler.toml` 中通过 `custom_domain = true` 为 Worker 绑定自己 Cloudflare 托管域名下的子域（例如本项目已绑定 `https://dada-api.87651818.xyz`）。这样大陆访客无需挂 VPN 即可直接加载模型列表并发起对话。

重新构建并推送博客即可生效。

---

## 二、密钥管理 `curl` 命令示例

先将下方两个变量替换为你自己的线上地址与管理口令：
- `https://dada-proxy.your-subdomain.workers.dev` → 你的 Worker 地址
- `YOUR_ADMIN_SECRET` → 你设置的 `ADMIN_SECRET`

### 一键生成 **1 元** 密钥
```bash
curl -X POST https://dada-proxy.your-subdomain.workers.dev/api/admin/keys \
  -H "Authorization: Bearer YOUR_ADMIN_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"budget_cny": 1, "count": 1, "note": "1元体验卡"}'
```

### 一键生成 **5 元** 密钥
```bash
curl -X POST https://dada-proxy.your-subdomain.workers.dev/api/admin/keys \
  -H "Authorization: Bearer YOUR_ADMIN_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"budget_cny": 5, "count": 1, "note": "5元好友卡"}'
```

### 一键生成 **10 元** 密钥（示例：一次生成 3 张）
```bash
curl -X POST https://dada-proxy.your-subdomain.workers.dev/api/admin/keys \
  -H "Authorization: Bearer YOUR_ADMIN_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"budget_cny": 10, "count": 3, "note": "10元定制卡"}'
```

### 查询指定密钥余额
```bash
curl "https://dada-proxy.your-subdomain.workers.dev/api/admin/keys?key=DADA-XXXX-XXXX" \
  -H "Authorization: Bearer YOUR_ADMIN_SECRET"
```

### 列出所有密钥
```bash
curl "https://dada-proxy.your-subdomain.workers.dev/api/admin/keys" \
  -H "Authorization: Bearer YOUR_ADMIN_SECRET"
```

### 给已有密钥充值 +5 元
```bash
curl -X PATCH https://dada-proxy.your-subdomain.workers.dev/api/admin/keys \
  -H "Authorization: Bearer YOUR_ADMIN_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"key": "DADA-XXXX-XXXX", "add_budget_cny": 5}'
```

### 禁用 / 重新启用密钥
```bash
# 禁用
curl -X PATCH https://dada-proxy.your-subdomain.workers.dev/api/admin/keys \
  -H "Authorization: Bearer YOUR_ADMIN_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"key": "DADA-XXXX-XXXX", "enabled": false}'

# 启用
curl -X PATCH https://dada-proxy.your-subdomain.workers.dev/api/admin/keys \
  -H "Authorization: Bearer YOUR_ADMIN_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"key": "DADA-XXXX-XXXX", "enabled": true}'
```

---

## 三、自定义价格表（可选）

内置常见模型单价（每百万 tokens 人民币），如需调整或新增模型，配置环境变量 `MODEL_PRICES_JSON`：
```json
{
  "deepseek-chat": { "input": 2, "output": 8 },
  "deepseek-reasoner": { "input": 4, "output": 16 },
  "gpt-4o-mini": { "input": 1.1, "output": 4.4 }
}
```
