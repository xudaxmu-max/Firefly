const storageKey = "firefly:booknav:favorites";
// 存储被禁用或写满时，Swup 切换页面仍能保留本次收藏。
let temporary: Set<string> | undefined;

function readStars(): Set<string> {
	if (temporary) return temporary;
	try {
		const data: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
		if (Array.isArray(data))
			return new Set(data.filter((url) => typeof url === "string"));
	} catch {
		// 浏览器限制访问，或保存的内容不是有效 JSON。
	}
	return new Set();
}

function normalize(value: string): string {
	return value.normalize("NFKC").toLowerCase().trim();
}

export class SiteDirectory extends HTMLElement {
	private controller?: AbortController;

	connectedCallback(): void {
		const input = this.querySelector("input");
		const catalog = this.querySelector<HTMLElement>(".catalog");
		const nav = this.querySelector("nav");
		const status = this.querySelector('[role="status"]');
		const empty = this.querySelector<HTMLElement>("[data-empty]");
		const message = empty?.querySelector("p");
		const reset = this.querySelector<HTMLButtonElement>("[data-reset]");
		if (!input || !catalog || !nav || !status || !empty || !message || !reset)
			return;

		this.controller = new AbortController();
		const { signal } = this.controller;
		const filters = Array.from(
			nav.querySelectorAll<HTMLButtonElement>("[data-filter]"),
		);
		const sections = Array.from(catalog.querySelectorAll("section"));
		const groups = sections.map((section) => ({
			section,
			count: section.querySelector("header span"),
			cards: Array.from(
				section.querySelectorAll<HTMLElement>("[data-site]"),
				(item) => ({
					item,
					search: normalize(item.dataset.site ?? ""),
					star: item.querySelector<HTMLButtonElement>("[data-star]"),
				}),
			),
		}));
		const cards = groups.flatMap((group) => group.cards);
		let stars = readStars();
		let active = 0;

		const render = (announcement = "") => {
			const words = normalize(input.value).split(/\s+/);
			// 前两项是全部和收藏，各分类计数独立于当前选中的筛选项。
			const counts = filters.map(() => 0);
			for (const [index, group] of groups.entries()) {
				const category = index + 2;
				let visible = 0;
				for (const { item, star, search } of group.cards) {
					const saved = stars.has(star?.dataset.star ?? "");
					if (star && star.getAttribute("aria-pressed") !== String(saved)) {
						star.setAttribute("aria-pressed", String(saved));
						star.title = saved ? "取消收藏" : "收藏";
					}
					const match = words.every((word) => search.includes(word));
					if (match) {
						counts[0]++;
						if (saved) counts[1]++;
						counts[category]++;
					}
					const selected =
						active === 0 || (active === 1 ? saved : active === category);
					item.hidden = !match || !selected;
					if (!item.hidden) visible++;
				}
				group.section.hidden = !visible;
				if (group.count) group.count.textContent = String(visible);
			}
			for (const [index, filter] of filters.entries()) {
				filter.setAttribute("aria-pressed", String(active === index));
				const count = filter.querySelector("span");
				if (count) count.textContent = String(counts[index]);
			}
			const total = counts[active];
			empty.hidden = total > 0;
			message.textContent =
				active === 1 && !stars.size
					? "还没有收藏，点击站点上的星标即可收藏"
					: "没有找到匹配的站点";
			const summary = total ? `共 ${total} 个站点` : message.textContent;
			if (status.textContent !== announcement + summary)
				status.textContent = announcement + summary;
		};

		const select = (index: number) => {
			const top = catalog.getBoundingClientRect().top;
			const offset = Number.parseFloat(
				getComputedStyle(catalog).scrollMarginTop,
			);
			active = index;
			render();
			if (top < offset - 2) catalog.scrollIntoView({ behavior: "instant" });
			// 横向分类条只在自身内部滚动，避免连带滚走首屏搜索框。
			if (nav.scrollWidth > nav.clientWidth) {
				const button = filters[index].getBoundingClientRect();
				const bar = nav.getBoundingClientRect();
				nav.scrollBy({
					left: button.left - bar.left + (button.width - bar.width) / 2,
				});
			}
		};
		filters.forEach((filter, index) => {
			filter.addEventListener("click", () => select(index), { signal });
		});
		reset.addEventListener(
			"click",
			() => {
				input.value = "";
				select(0);
				filters[0].focus({ preventScroll: true });
			},
			{ signal },
		);

		for (const [index, { item, star }] of cards.entries()) {
			const image = item.querySelector("img");
			if (image) {
				const loaded = () =>
					image.toggleAttribute("data-loaded", image.naturalWidth > 0);
				image.addEventListener("load", loaded, { signal });
				image.addEventListener("error", loaded, { signal });
				if (image.complete) loaded();
			}
			const url = star?.dataset.star;
			if (!star || !url) continue;
			star.addEventListener(
				"click",
				() => {
					const removed = stars.delete(url);
					if (!removed) stars.add(url);
					try {
						localStorage.setItem(storageKey, JSON.stringify([...stars]));
						temporary = undefined;
					} catch {
						temporary = stars;
					}
					const restoreFocus = star === document.activeElement && active === 1;
					const action = removed ? "已取消收藏" : "已收藏";
					render(action + (temporary ? "，刷新后无法保留本次更改。" : "。"));
					if (restoreFocus) {
						const next =
							cards.slice(index + 1).find((card) => !card.item.hidden) ??
							cards.findLast((card) => !card.item.hidden);
						(next?.star ?? reset).focus();
					}
				},
				{ signal },
			);
		}
		window.addEventListener(
			"storage",
			(event) => {
				if (event.key !== storageKey && event.key !== null) return;
				stars = readStars();
				render();
			},
			{ signal },
		);

		const clear = () => {
			input.value = "";
			input.focus();
			render();
		};
		this.querySelector("[data-clear]")?.addEventListener("click", clear, {
			signal,
		});
		input.addEventListener(
			"input",
			(event) => {
				if (!(event instanceof InputEvent && event.isComposing)) render();
			},
			{ signal },
		);
		// 有些输入法在确认候选字后才发出 Enter，避免同时打开首个结果。
		let compositionEnd = Number.NEGATIVE_INFINITY;
		input.addEventListener(
			"compositionend",
			(event) => {
				compositionEnd = event.timeStamp;
				render();
			},
			{ signal },
		);
		document.addEventListener(
			"keydown",
			(event) => {
				if (
					event.defaultPrevented ||
					event.isComposing ||
					(event.key === "Enter" && event.timeStamp - compositionEnd < 50) ||
					event.ctrlKey ||
					event.metaKey ||
					event.altKey ||
					event.repeat
				)
					return;
				const target = event.target;
				if (target === input) {
					if (event.key === "Escape" && input.value) {
						event.preventDefault();
						clear();
					} else if (event.key === "Enter") {
						event.preventDefault();
						cards
							.find((card) => !card.item.hidden)
							?.item.querySelector("a")
							?.click();
					}
				} else if (
					event.key === "/" &&
					target instanceof HTMLElement &&
					!target.isContentEditable &&
					!target.closest("input, textarea, select, dialog, [role=textbox]")
				) {
					event.preventDefault();
					input.focus();
					input.select();
				}
			},
			{ signal },
		);
		render();
	}

	disconnectedCallback(): void {
		this.controller?.abort();
		this.controller = undefined;
	}
}
