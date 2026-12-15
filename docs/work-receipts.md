# 首页工作小票

把[每日工作提示词](./daily-work-prompt.txt)交给有 HTTP 请求能力的 AI，之后只需提供工作简述和公开图床直链。需要写入时加上“发布”。站点、上传端都要配置好写入权限。

接口按日期保存公开小票。首页打印机和废纸篓都显示这些小票，撕下小票不会删除记录。废纸篓还单独列出加密工作日志的日期，选中后在浏览器内使用原日志密码解锁。公开接口不读取这些日志。

## 读写约定

- `GET /api/work-receipts/` 无需认证，按日期倒序返回最多 30 张公开小票。没有记录时返回 `{"entries":[]}`。
- 还有更早的记录时，响应会包含 `nextBefore`，值为本页最后一张小票的日期。把它作为 `GET /api/work-receipts/?before=YYYY-MM-DD` 的参数，读取该日期之前的小票，不包含当天。未返回 `nextBefore` 时已到末页。
- `before` 指定的日期可以没有小票。无效日历日期、格式错误、空值或重复传入 `before` 均返回 400。
- `PUT /api/work-receipts/` 需要 `Authorization: Bearer <WORK_RECEIPT_TOKEN>` 及 `Content-Type: application/json`。相同日期再次提交会完整覆盖当天内容。成功返回 `{"date":"YYYY-MM-DD"}`。
- 请求体最多 16 KiB，必填字段为 `date` 和 `items`。日期使用实际日历日期 `YYYY-MM-DD`。条目为 1 至 12 个单行纯文本字符串，每条非空、最多 120 个 Unicode 码点，保存时去除首尾空白。页面自动编号。
- `images` 可选，接受最多 6 条不同的公开 HTTPS 图片直链，每条最多 2048 个 Unicode 码点，不含空白字符和登录信息。图片按原顺序展示，点击可在新标签页打开原图。接口只存链接，图片仍由图床提供。请勿使用带有访问密钥的私密链接。
- 同日重写时，省略 `images` 或提交空数组都会清空原有图片链接。无图小票的 GET 响应不含 `images` 字段。

## 启用写入

本地开发在启动 `pnpm dev` 前通过进程环境注入临时的 `WORK_RECEIPT_TOKEN`。开发数据仅在当前进程的内存中，重启后清空。

线上使用仓库的 Cloudflare Worker 入口和现有 SQLite Durable Object 绑定，首次运行会自动创建独立的 `work_receipts` 表。准备上线时，在目标 Worker 的 Secrets 中设置独立的高强度随机令牌 `WORK_RECEIPT_TOKEN`。仅在服务端和可信的上传端保管，勿写入仓库、公开环境变量、前端或 URL。纯静态托管需另接同源 API。

## 本地调用

把以下结构中的占位内容替换为真实日期和公开条目，保存为 `receipt.json`，放在站点公开目录之外。

```json
{"date":"2026-12-16","items":["重做实验室入口","更新小游戏封面"],"images":["https://img.example.org/cover.png"]}
```

在已安全注入同一临时令牌的终端中运行。下面的命令从标准输入读取认证头，命令参数中不包含令牌值。

```sh
endpoint='http://localhost:4321/api/work-receipts/'
printf 'Authorization: Bearer %s\n' "${WORK_RECEIPT_TOKEN:?请先设置临时令牌}" |
  curl --fail-with-body --request PUT --header @- \
    --header 'Content-Type: application/json' \
    --data-binary @receipt.json "$endpoint"
curl --fail-with-body "$endpoint"
```

线上调用请使用本站 HTTPS 地址。服务端未设置令牌时写入返回 403，认证失败返回 401，内容无效返回 400，超出体积限制返回 413，格式不符返回 415。
