// 与 public/work-log/unlock.js 的 v1 格式一致。
type JournalBlock =
	| ["heading" | "text", string]
	| ["image", string, "image/png" | "image/jpeg" | "image/webp", string]
	| ["link", string, string];

export type JournalDocument = {
	date: string;
	title: string;
	blocks: JournalBlock[];
};

function validBase64(value: unknown): value is string {
	return (
		typeof value === "string" &&
		(value.endsWith("=") ? value.length % 4 === 0 : value.length % 4 !== 1) &&
		/^[A-Za-z0-9+/]+={0,2}$/.test(value)
	);
}

function bytes(value: unknown): Uint8Array<ArrayBuffer> {
	if (!validBase64(value)) throw new Error("日志数据格式无效");
	const raw = atob(value);
	const result = new Uint8Array(raw.length);
	for (let i = 0; i < raw.length; i++) result[i] = raw.charCodeAt(i);
	return result;
}

function validBlock(block: unknown): block is JournalBlock {
	if (!Array.isArray(block) || typeof block[1] !== "string") return false;
	const [kind, , value, data] = block;
	if (kind === "heading" || kind === "text") return true;
	if (typeof value !== "string") return false;
	if (kind === "image") {
		return (
			["image/png", "image/jpeg", "image/webp"].includes(value) &&
			validBase64(data)
		);
	}
	if (kind !== "link") return false;
	const url = new URL(value);
	return (
		url.protocol === "https:" &&
		url.origin === "https://github.com" &&
		!url.username &&
		!url.password
	);
}

function parseJournal(date: string, plain: ArrayBuffer): JournalDocument {
	const doc = JSON.parse(
		new TextDecoder("utf-8", { fatal: true }).decode(plain),
	);
	if (
		doc?.date !== date ||
		typeof doc.title !== "string" ||
		!Array.isArray(doc.blocks) ||
		!doc.blocks.every(validBlock)
	)
		throw new Error("日志内容不匹配");
	return { date, title: doc.title, blocks: doc.blocks };
}

function textElement(tag: "h2" | "h3" | "p" | "figcaption", text: string) {
	const element = document.createElement(tag);
	element.textContent = text;
	return element;
}

export function renderJournal(
	doc: JournalDocument,
	container: HTMLElement,
): void {
	const fragment = document.createDocumentFragment();
	// 旧日志用状态、标题和原因三个段落表示当天缺少佐证。只在解密后识别。
	const [status, heading, reason] = doc.blocks;
	const placeholder =
		doc.blocks.length === 3 &&
		status[0] === "text" &&
		status[1].endsWith("暂无佐证") &&
		heading[0] === "heading" &&
		reason[0] === "text";
	if (placeholder || !doc.blocks.length) {
		const note = document.createElement("div");
		note.className = "no-record";
		note.append(textElement("h2", "当天没有具体工作记录"));
		if (placeholder) note.append(textElement("p", reason[1]));
		container.replaceChildren(note);
		return;
	}
	const title = textElement("h2", doc.title);
	title.tabIndex = -1;
	fragment.append(title);
	for (const block of doc.blocks) {
		if (!validBlock(block)) throw new Error("日志段落无效");
		const [kind, label, value, data] = block;
		if (kind === "image") {
			const figure = document.createElement("figure");
			const image = document.createElement("img");
			image.alt = label;
			image.src = `data:${value};base64,${data}`;
			figure.append(image, textElement("figcaption", label));
			fragment.append(figure);
		} else if (kind === "link") {
			const line = document.createElement("p");
			const link = document.createElement("a");
			link.href = value;
			link.rel = "noreferrer";
			link.textContent = label;
			line.append(link);
			fragment.append(line);
		} else {
			fragment.append(textElement(kind === "heading" ? "h3" : "p", label));
		}
	}
	container.replaceChildren(fragment);
}

export async function readJournal(
	date: string,
	password: string,
	signal: AbortSignal,
): Promise<JournalDocument> {
	signal.throwIfAborted();
	if (typeof password !== "string" || !/^[0-9]{6}$/.test(password))
		throw new Error("请输入六位数字。");
	if (
		typeof date !== "string" ||
		!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
		date.startsWith("0000") ||
		!Number.isFinite(Date.parse(date)) ||
		new Date(date).toISOString().slice(0, 10) !== date
	)
		throw new Error("日志日期无效。");
	if (!globalThis.crypto?.subtle)
		throw new Error("请通过 HTTPS 或本机预览打开此页。");

	const response = await fetch(`/work-log/${date}/payload.json`, {
		signal,
		mode: "same-origin",
		credentials: "omit",
		redirect: "error",
		referrerPolicy: "no-referrer",
		cache: "no-store",
	});
	if (!response.ok) throw new Error("暂时未能加载日志。");
	const bundle = await response.json();
	if (bundle?.v !== 1) throw new Error("日志版本不受支持。");
	const salt = bytes(bundle.salt);
	const iv = bytes(bundle.iv);
	const sealed = bytes(bundle.sealed);
	signal.throwIfAborted();

	const encoder = new TextEncoder();
	const candidate = encoder.encode(password);
	try {
		const material = await crypto.subtle.importKey(
			"raw",
			candidate,
			"PBKDF2",
			false,
			["deriveKey"],
		);
		candidate.fill(0);
		signal.throwIfAborted();
		const key = await crypto.subtle.deriveKey(
			{ name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" },
			material,
			{ name: "AES-GCM", length: 256 },
			false,
			["decrypt"],
		);
		signal.throwIfAborted();
		const plain = await crypto.subtle.decrypt(
			{
				name: "AES-GCM",
				iv,
				additionalData: encoder.encode(`firefly-work-log/v1:${date}`),
			},
			key,
			sealed,
		);
		try {
			signal.throwIfAborted();
			return parseJournal(date, plain);
		} finally {
			new Uint8Array(plain).fill(0);
		}
	} finally {
		candidate.fill(0);
	}
}
