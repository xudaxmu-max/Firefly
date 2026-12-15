# 访问统计维护说明

首页地图和访问端图表共用同源接口 `/api/visits/`。每次成功的 `POST` 增加一次访问，`GET` 只读。浏览器在首次加载和 Swup 切页后上报，刷新也会计数。统计不做访客去重，可能包含自动化访问，也会漏掉未运行脚本或上报失败的访问。

## 本地开发与定位

运行 `pnpm dev` 后，Vite 插件 [visits-dev.mjs](../server/visits-dev.mjs) 使用进程内的 SQLite，重启即清空，数据与线上隔离。需要支持 `node:sqlite` 的 Node.js。

**默认启用本机出口查询。** 只有开发服务器收到来自回环地址的有效计数请求时，才由 Node 进程请求 `ipwho.is`。第三方会看到该请求的公网出口 IP。浏览器仅访问本站，开发服务器不转发浏览器请求头或访客 IP。查询超时上限为 3.5 秒，成功定位城市后缓存一小时，未能定位时只缓存一分钟。查询失败或直接从局域网访问时仍可计数，地图可能没有点位。

VPN 或代理可能改变 Node 的出口，仅在浏览器设置代理未必生效。切换网络后可重启开发服务刷新定位。本机反向代理也可能让远端访问看起来来自回环地址。对外演示时建议关闭这项查询，使用以下启动命令。

```sh
DEV_VISITOR_GEO=off pnpm dev
```

## Cloudflare 上线与验证

仓库使用 [Worker 入口](../server/worker.mjs) 同时提供静态资源和统计接口。[wrangler.jsonc](../wrangler.jsonc) 已配置 `dist`、`VISITOR_STATS` 绑定和 `VisitorStats` 的 SQLite Durable Object 迁移。保留绑定、类名和已有迁移记录，以便沿用原数据。

准备上线时，先确认 Wrangler 登录的目标账号和 Worker，使用默认静态构建，保持 `CF_WORKERS` 未设置。检查 `dist` 后再执行发布命令。第二条命令会实际发布。

```sh
pnpm build
pnpm exec wrangler deploy --config wrangler.jsonc
```

本地可用以下命令只读检查。线上将地址替换为本站 HTTPS 地址。

```sh
curl --fail --silent --show-error http://localhost:4321/api/visits/
```

确认响应为 JSON。打开博客并切换一页，检查浏览器网络面板中的 `POST` 是否携带 `X-Signal-Visit: 1` 且返回 200，再用 `GET` 核对 `total` 和当天计数。开启 DNT 或全局隐私控制（GPC）的浏览器只在有图表时读取数据，不上报访问。

仅发布 `dist` 到静态托管或运行默认的 `pnpm preview` 不会启动统计后端。此时需另接同源 API。若接口缺失或回退为 HTML，前端会显示数据不可用。

## 统计范围与隐私

- 线上定位只使用 Cloudflare 的 `request.cf`，不请求本地开发使用的第三方服务。经纬度按整度取整，缺少城市或有效坐标时仍计入总量及已知国家或地区。`places` 最多返回累计访问量最高的 50 个城市，地图连线仅作可视化。
- `total`、`countries` 和 `cities` 为累计值。`daily` 和 `devices` 返回上海时区当月及之前五个自然月至今天的数据。首页可切换近 7 天、近 6 周（周一开始）或近 6 个月，均含当前周期。查询窗口不会删除更早的汇总。
- [统计存储](../server/visitor-stats.mjs) 分别维护地区、日期和访问端汇总。服务端依据 User-Agent 粗分电脑、手机、平板和其他，无法准确识别所有设备。历史日计数中未记录设备的部分在图表中归入“其他”。
- 本站统计库不保存原始 IP、完整 User-Agent、精确坐标或个人访问轨迹。浏览器上报时不附带 Cookie 或来源页。汇总接口公开可读，包括访问量较少的城市。
