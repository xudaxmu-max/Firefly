import {
	classifyDevice,
	coarseLocation,
	createVisitStore,
} from "./visitor-stats.mjs";
import {
	createReceiptStore,
	handleWorkReceipts,
	receiptPath,
} from "./work-receipts.mjs";

// 仅为回环访问解析开发机本身的网络出口。请求不附带访客 IP 或浏览器请求头。
async function localCity() {
	try {
		const response = await fetch(
			"https://ipwho.is/?fields=success,country_code,city,latitude,longitude",
			{ signal: AbortSignal.timeout(3500) },
		);
		if (response.ok) {
			const data = await response.json();
			if (data.success)
				return coarseLocation({ ...data, country: data.country_code });
		}
	} catch {
		// 离线开发仍正常计数。
	}
	return {};
}

// 仅在当前开发进程内计数，不写入线上数据库。
export function visitsDev() {
	return {
		name: "local-visitor-stats",
		apply: "serve",
		configureServer(server) {
			const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
			const db = new DatabaseSync(":memory:");
			const exec = (sql, ...params) => db.prepare(sql).all(...params);
			const stats = createVisitStore(exec);
			const receipts = createReceiptStore(exec);
			let city;
			let expires = 0;
			server.httpServer?.once("close", () => db.close());
			server.middlewares.use(async (request, response, next) => {
				const pathname = request.url.split("?")[0];
				if (receiptPath.test(pathname)) {
					const result = await handleWorkReceipts(
						{
							url: request.url,
							method: request.method,
							headers: new Headers(request.headers),
							body: request.iterator({ destroyOnReturn: false }),
						},
						receipts,
						request.method === "PUT"
							? process.env.WORK_RECEIPT_TOKEN
							: undefined,
					);
					request.resume();
					response.writeHead(result.status, Object.fromEntries(result.headers));
					response.end(await result.text());
					return;
				}
				if (!/^\/api\/visits\/?$/.test(pathname)) return next();
				const write = request.method === "POST";
				if (
					write &&
					(request.headers["x-signal-visit"] !== "1" ||
						!["same-origin", undefined].includes(
							request.headers["sec-fetch-site"],
						))
				) {
					response.writeHead(403).end();
					return;
				}
				if (!write && request.method !== "GET") {
					response.writeHead(405, { Allow: "GET, POST" }).end();
					return;
				}
				const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
					request.socket.remoteAddress,
				);
				let place = {};
				if (write && local && process.env.DEV_VISITOR_GEO !== "off") {
					if (!city || Date.now() >= expires) {
						expires = Date.now() + 3600000;
						city = localCity().then((location) => {
							// 短时断网时，下一分钟的访问就可重新获取城市。
							if (!location.city) expires = Date.now() + 60000;
							return location;
						});
					}
					place = await city;
				}
				if (response.destroyed) return;
				response.writeHead(200, {
					"Content-Type": "application/json",
					"Cache-Control": "no-store",
				});
				const data = write
					? stats(place, classifyDevice(request.headers["user-agent"]))
					: stats();
				response.end(JSON.stringify(data));
			});
		},
	};
}
