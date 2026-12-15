import { DurableObject } from "cloudflare:workers";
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

export class VisitorStats extends DurableObject {
	#exec = (sql, ...params) =>
		this.ctx.storage.sql.exec(sql, ...params).toArray();
	#store = createVisitStore(this.#exec);
	#receipts = createReceiptStore(this.#exec);

	receipts(entry, before) {
		return this.#receipts(entry, before);
	}

	stats(location, device) {
		if (location === undefined) return this.#store();
		// 一次访问的地域、日期与访问端汇总必须同时提交。
		return this.ctx.storage.transactionSync(() =>
			this.#store(location, device),
		);
	}
}

function siteStorage(env) {
	return env.VISITOR_STATS.get(env.VISITOR_STATS.idFromName("site"));
}

function json(data, status = 200, headers = {}) {
	return Response.json(data, {
		status,
		headers: { "Cache-Control": "no-store", ...headers },
	});
}

export default {
	async fetch(request, env) {
		const { pathname, origin } = new URL(request.url);
		if (receiptPath.test(pathname)) {
			return handleWorkReceipts(
				request,
				(entry, before) => siteStorage(env).receipts(entry, before),
				request.method === "PUT" ? env.WORK_RECEIPT_TOKEN : undefined,
			);
		}
		if (pathname !== "/api/visits" && pathname !== "/api/visits/") {
			return env.ASSETS.fetch(request);
		}

		let location;
		let device;
		if (request.method === "POST") {
			const headers = request.headers;
			if (
				headers.get("X-Signal-Visit") !== "1" ||
				(headers.has("Origin") && headers.get("Origin") !== origin) ||
				(headers.has("Sec-Fetch-Site") &&
					headers.get("Sec-Fetch-Site") !== "same-origin")
			) {
				return json({ error: "Forbidden" }, 403);
			}
			location = coarseLocation(request.cf);
			device = classifyDevice(headers.get("User-Agent"));
		} else if (request.method !== "GET") {
			return json({ error: "Method not allowed" }, 405, { Allow: "GET, POST" });
		}

		try {
			return json(await siteStorage(env).stats(location, device));
		} catch {
			return json({ error: "Statistics unavailable" }, 503);
		}
	},
};
