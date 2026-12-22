"use strict";
const rounds = 600000;
const context = "firefly-work-log/v1:";
const host = document.querySelector("main[data-date]");
const gate = document.getElementById("gate");
const input = document.getElementById("secret");
const button = document.getElementById("open");
const status = document.getElementById("status");
const content = document.getElementById("entry");
const relock = document.getElementById("relock");
const outline = document.getElementById("journal-outline");
const toc = document.getElementById("journal-toc");
const viewer = document.getElementById("image-viewer");
const viewerFigure = viewer.querySelector("figure");
let generation = 0;

function lock() {
	const current = host.dataset.date === "2026-12-22";
	input.maxLength = current ? 32 : 6;
	input.inputMode = current ? "text" : "numeric";
	input.placeholder = current ? "访问密码" : "六位数字";
	generation++;
	input.value = "";
	input.disabled = false;
	button.disabled = false;
	status.textContent = "";
	if (viewer.open) viewer.close();
	viewerFigure.replaceChildren();
	content.replaceChildren();
	content.hidden = true;
	toc.replaceChildren();
	outline.hidden = true;
	relock.hidden = true;
	gate.hidden = false;
}
document.addEventListener("worklog:date-change", lock);
window.addEventListener("pagehide", lock);
relock.addEventListener("click", () => {
	lock();
	input.focus();
});
viewer.querySelector("button").addEventListener("click", () => viewer.close());
viewer.addEventListener("close", () => {
	// A queued close event from a previous image must not clear a reopened viewer.
	if (!viewer.open) viewerFigure.replaceChildren();
});
const encode = (s) => new TextEncoder().encode(s);
const base64Bytes = (s) =>
	Uint8Array.from(atob(s), (character) => character.charCodeAt(0));

function txt(tag, value) {
	if (typeof value !== "string") throw Error("Unexpected document");
	const node = document.createElement(tag);
	node.textContent = value;
	return node;
}
function openImage(image, label) {
	const full = image.cloneNode();
	full.removeAttribute("loading");
	viewerFigure.replaceChildren(full, txt("figcaption", label));
	viewer.showModal();
}
function render(doc) {
	if (doc.date !== host.dataset.date || !Array.isArray(doc.blocks))
		throw Error("Unexpected document");
	const header = document.createElement("header");
	header.className = "post-header";
	const title = txt("h1", doc.title);
	title.tabIndex = -1;
	const meta = document.createElement("div");
	meta.className = "post-meta";
	const date = txt("time", doc.date);
	date.dateTime = doc.date;
	meta.append(date, txt("span", "工作日志"), txt("span", "密码保护"));
	header.append(title, meta);
	const prose = document.createElement("div");
	prose.className = "article-reading journal-prose";
	const chapters = document.createDocumentFragment();
	const mobileOutline = document.createElement("details");
	mobileOutline.className = "mobile-outline";
	const mobileNav = document.createElement("nav");
	mobileNav.setAttribute("aria-label", "章节");
	mobileOutline.append(txt("summary", "文章目录"), mobileNav);
	let section = 0;
	for (const [kind, label, value, bytes] of doc.blocks) {
		if (kind === "heading") {
			const heading = txt("h2", label);
			heading.id = `log-section-${++section}`;
			prose.append(heading);
			for (const nav of [chapters, mobileNav]) {
				const item = txt("a", label);
				item.href = `#${heading.id}`;
				item.addEventListener("click", (event) => {
					event.preventDefault();
					heading.scrollIntoView({ block: "start" });
					heading.tabIndex = -1;
					heading.focus({ preventScroll: true });
				});
				nav.append(item);
			}
		} else if (kind === "text") prose.append(txt("p", label));
		else if (kind === "image" && ["image/png", "image/jpeg", "image/webp"].includes(value)) {
			if (typeof bytes !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(bytes))
				throw Error("Unexpected image");
			const figure = document.createElement("figure");
			const image = document.createElement("img");
			image.alt = label;
			image.src = `data:${value};base64,${bytes}`;
			image.loading = "lazy";
			image.decoding = "async";
			const open = document.createElement("button");
			open.type = "button";
			open.className = "image-open";
			open.setAttribute("aria-label", `放大查看：${label}`);
			open.append(image);
			open.addEventListener("click", () => openImage(image, label));
			figure.append(open, txt("figcaption", label));
			prose.append(figure);
		} else if (kind === "link") {
			const url = new URL(value);
			if (url.origin !== "https://github.com" || url.username || url.password)
				throw Error("Unexpected URL");
			const link = txt("a", label);
			link.href = url.href;
			link.rel = "noreferrer";
			const line = document.createElement("p");
			line.append(link);
			prose.append(line);
		} else throw Error("Unexpected block");
	}
	if (section > 0) header.append(mobileOutline);
	content.replaceChildren(header, prose);
	toc.replaceChildren(chapters);
	outline.hidden = section === 0;
	relock.hidden = false;
	content.hidden = false;
	gate.hidden = true;
	title.focus({ preventScroll: true });
}
async function unlock() {
	if (button.disabled) return;
	if (!globalThis.crypto?.subtle) {
		status.textContent = "请通过 HTTPS 或本机预览打开此页。";
		return;
	}
	const current = host.dataset.date === "2026-12-22";
	if (!(current ? /^[A-Za-z0-9_-]{32}$/ : /^[0-9]{6}$/).test(input.value)) {
		status.textContent = current ? "请输入此日志的访问密码。" : "请输入六位数字。";
		input.focus();
		return;
	}
	const selectedDate = host.dataset.date;
	const request = ++generation;
	const candidate = encode(input.value);
	input.value = "";
	button.disabled = true;
	input.disabled = true;
	status.textContent = "正在解锁…";
	let bundle;
	try {
		const response = await fetch(`/work-log/${selectedDate}/payload.json`, {
			credentials: "omit",
			redirect: "error",
		});
		if (!response.ok) throw Error("Document unavailable");
		bundle = await response.json();
		if (bundle.v !== 1) throw Error("Unexpected version");
	} catch {
		if (request === generation)
			status.textContent = "暂时未能加载日志，请刷新后重试。";
	}
	if (bundle?.v === 1) {
		try {
			const material = await crypto.subtle.importKey(
				"raw",
				candidate,
				"PBKDF2",
				false,
				["deriveKey"],
			);
			candidate.fill(0);
			const key = await crypto.subtle.deriveKey(
				{
					name: "PBKDF2",
					salt: base64Bytes(bundle.salt),
					iterations: rounds,
					hash: "SHA-256",
				},
				material,
				{ name: "AES-GCM", length: 256 },
				false,
				["decrypt"],
			);
			const plain = await crypto.subtle.decrypt(
				{
					name: "AES-GCM",
					iv: base64Bytes(bundle.iv),
					additionalData: encode(context + selectedDate),
				},
				key,
				base64Bytes(bundle.sealed),
			);
			if (request !== generation) return;
			render(
				JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plain)),
			);
			status.textContent = "";
		} catch {
			if (request === generation)
				status.textContent = "无法解锁。请检查密码后重试。";
		}
	}
	candidate.fill(0);
	if (request !== generation) return;
	input.disabled = false;
	button.disabled = false;
	if (!gate.hidden) input.focus();
}
button.addEventListener("click", unlock);
input.addEventListener("keydown", (event) => {
	if (event.key === "Enter") {
		event.preventDefault();
		unlock();
	}
});
