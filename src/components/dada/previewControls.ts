// Only locally produced bytes can become links, never paths or remote URLs.
export const filePattern: RegExp =
	/\.(?:png|jpe?g|webp|gif|svg|pdf|xlsx?|csv|tsv|docx|pptx|txt|md|json|html?|xml|wav|mp3|mp4|zip)$/i;
const icons = {
	code: '<path d="m7 7-5 5 5 5m10-10 5 5-5 5m-3-14-4 18"/>',
	result:
		'<rect x="2.5" y="3.5" width="19" height="14" rx="3"/><path d="M9 21h6m-3-3v3"/><path fill="currentColor" stroke="none" d="M10 7v7l6-3.5z"/>',
	open: '<path d="M14 4h6v6m0-6L10 14m0-9H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4"/>',
	download:
		'<path d="M12 3v12m-5-5 5 5 5-5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
	file: '<path d="M14 2.5H6A1.5 1.5 0 0 0 4.5 4v16A1.5 1.5 0 0 0 6 21.5h12a1.5 1.5 0 0 0 1.5-1.5V8L14 2.5ZM14 3v5h5M9 12h6m-6 4h4"/>',
};

function glyph(icon: keyof typeof icons) {
	const span = document.createElement("span");
	span.setAttribute("aria-hidden", "true");
	span.innerHTML =
		'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
		icons[icon] +
		"</svg>";
	return span;
}

function action(icon: keyof typeof icons, label: string, onClick: () => void) {
	const button = document.createElement("button");
	button.type = "button";
	button.className = "dada-preview-action";
	button.title = label;
	button.setAttribute("aria-label", label);
	button.append(glyph(icon));
	button.addEventListener("click", onClick);
	return button;
}

export function setupViews(
	block: HTMLElement,
	panel: HTMLElement,
	open?: () => void,
): void {
	const bar = block.querySelector<HTMLElement>(".dada-codebar");
	const pre = block.querySelector<HTMLElement>(".dada-pre");
	if (!bar || !pre) return;
	const group = document.createElement("div");
	group.className = "dada-view-toggle";
	group.setAttribute("role", "group");
	group.setAttribute("aria-label", "切换视图");
	const code = action("code", "查看代码", () => select(true));
	const result = action("result", "查看运行结果", () => select(false));
	function select(showCode: boolean) {
		if (!pre) return;
		pre.hidden = !showCode;
		panel.hidden = showCode;
		code.setAttribute("aria-pressed", String(showCode));
		result.setAttribute("aria-pressed", String(!showCode));
	}
	group.append(code, result);
	bar.prepend(group);
	if (open)
		bar
			.querySelector(".dada-code-copy")
			?.before(action("open", "在新窗口打开网页", open));
	select(false);
}

// Only follow new results when the reader is already near the bottom.
export function appendResult(panel: HTMLElement, child: HTMLElement): void {
	const area = panel.closest<HTMLElement>(".dada-messages-scroll");
	const follow =
		area && area.scrollHeight - area.scrollTop - area.clientHeight < 90;
	panel.append(child);
	if (area && follow) area.scrollTop = area.scrollHeight;
}

export function createDownloads(
	node: HTMLElement,
	signal: AbortSignal,
): (name: string, data: BlobPart) => boolean {
	const list = document.createElement("div");
	list.className = "dada-downloads";
	list.setAttribute("aria-label", "生成的文件");
	list.setAttribute("role", "group");
	const names = new Set<string>();
	let total = 0;
	signal.addEventListener(
		"abort",
		() => {
			for (const a of list.querySelectorAll("a")) URL.revokeObjectURL(a.href);
			list.remove();
		},
		{ once: true },
	);

	function add(filename: string, data: BlobPart) {
		if (signal.aborted || !filePattern.test(filename)) return false;
		const blob = new Blob([data], { type: "application/octet-stream" });
		if (
			!blob.size ||
			names.size >= 24 ||
			blob.size > 16 * 1024 * 1024 ||
			total + blob.size > 48 * 1024 * 1024
		)
			return false;
		total += blob.size;
		const base = filename
			.replace(/[\\/:*?"<>|\p{Cc}\p{Cf}]/gu, "_")
			.slice(-100);
		let name = base;
		for (let n = 2; names.has(name); n++)
			name = base.replace(/(\.\w+)$/, ` (${n})$1`);
		names.add(name);
		const link = document.createElement("a");
		link.download = name;
		link.href = URL.createObjectURL(blob);
		link.title = `下载 ${name}`;
		link.setAttribute("aria-label", link.title);
		link.setAttribute("data-no-swup", "");
		const label = document.createElement("strong");
		label.textContent = name;
		const size = document.createElement("small");
		size.textContent =
			blob.size >= 1048576
				? `${(blob.size / 1048576).toFixed(1)} MB`
				: `${Math.ceil(blob.size / 1024)} KB`;
		link.append(glyph("file"), label, size, glyph("download"));
		if (!list.parentNode) node.append(list);
		appendResult(list, link);
		return true;
	}
	return add;
}
