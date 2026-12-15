import { timingSafeEqual } from "node:crypto";

export const receiptPath = /^\/api\/work-receipts\/?$/;
const maxBytes = 16 * 1024;
const pageSize = 30;

// 仅存主动提交的公开条目，与其他日志和访问记录完全分开。
export function createReceiptStore(exec) {
	exec(`CREATE TABLE IF NOT EXISTS work_receipts (
		date TEXT PRIMARY KEY,
		items TEXT NOT NULL,
		images TEXT NOT NULL DEFAULT '[]'
	)`);
	// 兼容旧表，保留每张纯文字小票，仅在存储初始化时检查列。
	const columns = exec("PRAGMA table_info(work_receipts)");
	if (!columns.some(({ name }) => name === "images")) {
		exec(
			"ALTER TABLE work_receipts ADD COLUMN images TEXT NOT NULL DEFAULT '[]'",
		);
	}
	return (entry, before) => {
		if (entry) {
			exec(
				`INSERT INTO work_receipts (date, items, images) VALUES (?, ?, ?)
				ON CONFLICT (date) DO UPDATE SET items = excluded.items, images = excluded.images`,
				entry.date,
				JSON.stringify(entry.items),
				JSON.stringify(entry.images ?? []),
			);
			return { date: entry.date };
		}
		// 日期是唯一主键。多取一张判断是否还有下一页，游标不包含当天。
		const rows = exec(
			`SELECT date, items, images FROM work_receipts
				${before ? "WHERE date < ?" : ""}
				ORDER BY date DESC LIMIT ?`,
			...(before ? [before] : []),
			pageSize + 1,
		);
		const entries = rows.slice(0, pageSize).map(({ date, items, images }) => {
			const entry = { date, items: JSON.parse(items) };
			const links = JSON.parse(images);
			if (links.length) entry.images = links;
			return entry;
		});
		if (rows.length > pageSize)
			return { entries, nextBefore: entries.at(-1).date };
		return { entries };
	};
}

function validDate(date) {
	if (typeof date !== "string" || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(date))
		return false;
	const day = new Date(date);
	return (
		Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === date
	);
}

function validImages(images) {
	if (!Array.isArray(images) || images.length > 6) return false;
	const seen = new Set();
	for (const src of images) {
		if (
			typeof src !== "string" ||
			Array.from(src).length > 2048 ||
			/[\s\p{Cc}\p{Cf}\p{Cs}\\]/u.test(src) ||
			!/^https:\/\/[^/?#@]+(?:[/?#]|$)/i.test(src)
		)
			return false;
		try {
			const url = new URL(src);
			if (url.username || url.password || seen.has(url.href)) return false;
			seen.add(url.href);
		} catch {
			return false;
		}
	}
	return true;
}

function validReceipt(value) {
	if (
		!value ||
		typeof value !== "object" ||
		Object.keys(value).some((key) => !["date", "items", "images"].includes(key))
	)
		return false;
	const { date, items, images = [] } = value;
	return (
		validDate(date) &&
		validImages(images) &&
		Array.isArray(items) &&
		items.length >= 1 &&
		items.length <= 12 &&
		items.every(
			(item) =>
				typeof item === "string" &&
				item.trim() &&
				!/[\p{Cc}\p{Zl}\p{Zp}]/u.test(item) &&
				Array.from(item).length <= 120,
		)
	);
}

function reply(data, status = 200, headers = {}) {
	return Response.json(data, {
		status,
		headers: {
			"Cache-Control": "no-store",
			"X-Content-Type-Options": "nosniff",
			...headers,
		},
	});
}

async function putReceipt(request, store, token) {
	const { headers } = request;
	if (!token?.trim()) return reply({ error: "Publishing disabled" }, 403);
	const encoder = new TextEncoder();
	const expected = encoder.encode(`Bearer ${token}`);
	const supplied = encoder.encode(headers.get("Authorization") ?? "");
	if (
		expected.length !== supplied.length ||
		!timingSafeEqual(expected, supplied)
	) {
		return reply({ error: "Unauthorized" }, 401, {
			"WWW-Authenticate": "Bearer",
		});
	}
	if (
		headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !==
		"application/json"
	) {
		return reply({ error: "Expected application/json" }, 415);
	}

	const tooLarge = () => reply({ error: "Payload too large" }, 413);
	if (Number(headers.get("Content-Length")) > maxBytes) return tooLarge();
	let entry;
	try {
		// 同时限制分块请求的实际字节数，不能只依赖 Content-Length。
		const decoder = new TextDecoder("utf-8", { fatal: true });
		let bytes = 0;
		let text = "";
		for await (const chunk of request.body) {
			bytes += chunk.byteLength;
			if (bytes > maxBytes) return tooLarge();
			text += decoder.decode(chunk, { stream: true });
		}
		entry = JSON.parse(text + decoder.decode());
	} catch {
		return reply({ error: "Invalid JSON" }, 400);
	}
	if (!validReceipt(entry)) return reply({ error: "Invalid receipt" }, 400);
	return reply(
		await store({
			date: entry.date,
			items: entry.items.map((item) => item.trim()),
			...(entry.images?.length ? { images: entry.images } : {}),
		}),
	);
}

export async function handleWorkReceipts(request, store, token) {
	try {
		if (request.method === "GET") {
			const params = new URL(request.url, "http://localhost").searchParams;
			const dates = params.getAll("before");
			if (dates.length > 1 || (dates.length && !validDate(dates[0])))
				return reply({ error: "Invalid before date" }, 400);
			return reply(await store(undefined, dates[0]));
		}
		if (request.method === "PUT")
			return await putReceipt(request, store, token);
		return reply({ error: "Method not allowed" }, 405, { Allow: "GET, PUT" });
	} catch {
		return reply({ error: "Work receipts unavailable" }, 503);
	}
}
