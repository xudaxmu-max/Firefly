import { fetchGalleryPhotos } from "@/utils/gallery-host";

// 本地照片随 HTML 到达。图床请求仅增强公开总览，单独相册没有这份模板。
export function loadHostedPhotos(
	root: HTMLElement,
	selector: string,
	refresh: () => void,
): (() => void) | undefined {
	const template = root.querySelector<HTMLTemplateElement>(
		"template[data-gallery-host]",
	);
	const container = root.querySelector<HTMLElement>(selector);
	const card = template?.content.querySelector("a");
	if (!template || !card || !container) return;

	const controller = new AbortController();
	const { signal } = controller;
	const status = root.querySelector<HTMLElement>("[data-gallery-status]");
	let disposed = false;
	const timer = window.setTimeout(() => controller.abort(), 8000);
	const load = async () => {
		const host = JSON.parse(template.dataset.galleryHost || "{}");
		const photos = await fetchGalleryPhotos(host, signal);
		// 松手后再合并，避免卸载正在处理拖动的组件。
		if (!signal.aborted && root.matches("[dragging], [data-dragging]")) {
			await new Promise<void>((resolve) => {
				const release = () => resolve();
				window.addEventListener("pointerup", release, { signal });
				window.addEventListener("pointercancel", release, { signal });
				signal.addEventListener("abort", release, { once: true });
			});
		}
		if (signal.aborted || !root.isConnected) return;

		const links = Array.from(
			container.querySelectorAll<HTMLAnchorElement>("a[data-fancybox]"),
		);
		const local = links.length;
		const seen = new Set(links.map((link) => link.href));
		const date = new Intl.DateTimeFormat("sv-SE", {
			timeZone: template.dataset.zone || undefined,
		});
		for (const { src, time } of photos) {
			if (seen.has(src)) continue;
			const link = card.cloneNode(true) as HTMLAnchorElement;
			const image = link.querySelector("img");
			if (!image) continue;
			link.href = src;
			link.dataset.time = String(time);
			link.dataset.day = time ? date.format(time) : "";
			image.src = src;
			image.alt = ["图床相册", link.dataset.day].filter(Boolean).join(" · ");
			links.push(link);
		}
		if (links.length === local) {
			if (status) status.textContent = "暂无照片";
			return;
		}
		links.sort((a, b) => Number(b.dataset.time) - Number(a.dataset.time));
		for (const [i, link] of links.entries()) {
			const image = link.querySelector("img");
			if (!image) continue;
			const label = image.alt.replace(/ · \d+ \/ \d+$/, "");
			image.alt = `${label} · ${i + 1} / ${links.length}`;
			link.setAttribute("aria-label", image.alt);
		}
		// 本地照片已按时间排列，保留原节点和焦点，只把新增照片插入相应位置。
		const atStart =
			!container.scrollLeft && !container.matches(":focus-within");
		for (let i = links.length - 1; i >= 0; i--) {
			if (!links[i].parentNode)
				container.insertBefore(links[i], links[i + 1] ?? null);
		}
		// 横向滚动时浏览器会重新吸附原照片，尚未浏览时则从最新一张开始。
		if (atStart) container.scrollLeft = 0;
		status?.remove();
		refresh();
		if (!local) document.dispatchEvent(new Event("dynamic-gallery:ready"));
	};

	void load()
		.catch((error) => {
			if (!disposed && status) status.textContent = "暂时无法加载照片";
			if (import.meta.env.DEV && !signal.aborted)
				console.warn("无法同步公开图床，继续显示本地照片。", error);
		})
		.finally(() => {
			window.clearTimeout(timer);
			controller.abort();
		});

	return () => {
		disposed = true;
		controller.abort();
		window.clearTimeout(timer);
	};
}
