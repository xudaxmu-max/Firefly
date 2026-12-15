import { bindShelfRail } from "./shelf-rail";

// Watermelon UI Journal Navigation，用原生控件配合 Astro 的静态文章和 Swup。
export class JournalNavigation extends HTMLElement {
	private events?: AbortController;

	connectedCallback(): void {
		// 分类与标签筛选由父组件完成，剔除筛选后没有文章的日期。
		customElements.whenDefined("archive-panel").then(() => {
			if (this.isConnected && !this.events) this.mount();
		});
	}

	disconnectedCallback(): void {
		this.events?.abort();
		this.events = undefined;
	}

	private mount(): void {
		const buttons = this.querySelectorAll<HTMLButtonElement>(".track button");
		const [previous, next, fold] =
			this.querySelectorAll<HTMLButtonElement>(".toolbar button");
		const filter = this.querySelector("select");
		if (!filter || !previous || !next || !fold) return;
		const dates = Array.from(
			this.querySelectorAll<HTMLElement>(".month"),
			(panel, i) => {
				const days = Array.from(
					panel.querySelectorAll<HTMLElement>(".day"),
				).filter((day) => day.querySelector(".archive-post:not([hidden])"));
				buttons[i].hidden = !days.length;
				panel.hidden = true;
				return { panel, days };
			},
		).filter((month) => month.days.length);
		this.hidden = !dates.length;
		if (!dates.length) return;

		this.events = new AbortController();
		const { signal } = this.events;
		const motion = matchMedia("(prefers-reduced-motion: no-preference)");
		let current = -1;
		const year = this.dataset.year ?? "";
		const saved = history.state?.archive?.[year];
		const restored = dates.findIndex(({ panel }) => panel.id === saved?.month);
		if (restored >= 0) this.toggleAttribute("data-collapsed", saved.collapsed);

		const showPosts = () => {
			const { panel, days } = dates[current];
			let shown = 0;
			for (const day of days) {
				day.hidden = !!filter.value && filter.value !== day.dataset.day;
				if (!day.hidden)
					shown += day.querySelectorAll(".archive-post:not([hidden])").length;
			}
			panel.dataset.count = String(shown);
			if (this.hasAttribute("data-ready")) {
				const state = history.state;
				const choice = {
					month: panel.id,
					day: filter.value,
					collapsed: this.hasAttribute("data-collapsed"),
				};
				history.replaceState(
					{ ...state, archive: { ...state?.archive, [year]: choice } },
					"",
				);
			}
		};
		filter.addEventListener("change", showPosts, { signal });
		fold.setAttribute(
			"aria-expanded",
			String(!this.hasAttribute("data-collapsed")),
		);
		fold.addEventListener(
			"click",
			() => {
				const collapsed = this.toggleAttribute("data-collapsed");
				fold.setAttribute("aria-expanded", String(!collapsed));
				showPosts();
			},
			{ signal },
		);

		const change = (index: number) => {
			const { panel, days } = dates[index];
			const direction = index > current ? 1 : -1;
			const animate = current >= 0 && motion.matches;
			if (current >= 0) dates[current].panel.hidden = true;
			current = index;
			previous.disabled = index === 0;
			next.disabled = index === dates.length - 1;
			filter.replaceChildren(
				new Option("全部日期", ""),
				...days.map((day) => {
					const value = day.dataset.day ?? "";
					return new Option(
						`${Number(value.slice(5, 7))}月${Number(value.slice(-2))}日`,
						value,
					);
				}),
			);
			if (
				!this.hasAttribute("data-ready") &&
				days.some((day) => day.dataset.day === saved?.day)
			) {
				filter.value = saved.day;
			}
			filter.hidden = days.length < 2;
			showPosts();
			panel.hidden = false;
			panel.scrollTop = 0;
			if (animate)
				panel.animate(
					[
						{ opacity: 0, transform: `translateY(${direction * 8}px)` },
						{ opacity: 1, transform: "none" },
					],
					{ duration: 250, easing: "ease-out" },
				);
		};

		const select = bindShelfRail(
			this,
			signal,
			restored >= 0 ? restored : dates.length - 1,
			change,
		);
		if (!select) return;
		previous.addEventListener("click", () => select(current - 1), { signal });
		next.addEventListener("click", () => select(current + 1), { signal });
	}
}
