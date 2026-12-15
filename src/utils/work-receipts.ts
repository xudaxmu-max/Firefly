export type Receipt = { date: string; items: string[]; images?: string[] };

export function receipts(input: unknown): Receipt[] {
	if (!Array.isArray(input)) return [];
	const records = new Map<string, Receipt>();
	for (const entry of input) {
		const date = entry?.date;
		if (
			typeof date !== "string" ||
			!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
			!Number.isFinite(Date.parse(date)) ||
			new Date(date).toISOString().slice(0, 10) !== date ||
			!Array.isArray(entry.items)
		)
			continue;
		const items = entry.items
			.filter((line: unknown): line is string => typeof line === "string")
			.map((line: string) => line.trim())
			.filter(Boolean);
		if (!items.length) continue;
		const images = Array.isArray(entry.images)
			? entry.images.filter(validImage).slice(0, 6)
			: [];
		records.set(date, { date, items, images });
	}
	return [...records.values()].sort((a, b) => b.date.localeCompare(a.date));
}

function validImage(value: unknown): value is string {
	if (
		typeof value !== "string" ||
		Array.from(value).length > 2048 ||
		!/^https:\/\/[^/?#@]+(?:[/?#]|$)/i.test(value) ||
		/[\s\p{Cc}\p{Cf}\p{Cs}\\]/u.test(value) ||
		!URL.canParse(value)
	)
		return false;
	const url = new URL(value);
	return !url.username && !url.password;
}

export function renderReceipt(container: HTMLElement, receipt: Receipt): void {
	container.replaceChildren();
	if (!receipt.items.length) return;
	const list = document.createElement("ol");
	list.className = "work-items";
	for (const text of receipt.items) {
		const li = document.createElement("li");
		li.textContent = text;
		list.append(li);
	}
	container.append(list);
	if (!receipt.images?.length) return;
	const photos = document.createElement("div");
	photos.className = "work-photos";
	receipt.images.forEach((src, index) => {
		const link = document.createElement("a");
		link.href = src;
		link.target = "_blank";
		link.rel = "noopener noreferrer";
		link.dataset.noSwup = "";
		link.setAttribute(
			"aria-label",
			`查看 ${receipt.date} 的第 ${index + 1} 张原图`,
		);
		const image = document.createElement("img");
		image.alt = `配图 ${index + 1}`;
		image.loading = "lazy";
		image.referrerPolicy = "no-referrer";
		image.addEventListener(
			"error",
			() => {
				link.textContent = `图 ${index + 1}`;
			},
			{ once: true },
		);
		image.src = src;
		link.append(image);
		photos.append(link);
	});
	container.append(photos);
}
