import { journal } from "@/data/journal";
import { type Receipt, receipts, renderReceipt } from "@/utils/work-receipts";
import { mountReceiptBasket } from "./ReceiptBasket";

export function journalReceipts(): Receipt[] {
	const entries = receipts(
		Object.entries(journal).map(([date, line]) => ({ date, items: [line] })),
	);
	if (entries.length) return entries;
	const date = new Intl.DateTimeFormat("sv-SE", {
		timeZone: "Asia/Hong_Kong",
	}).format(new Date());
	return [{ date, items: [] }];
}

export function mountReceiptPrinter(host: HTMLElement): () => void {
	const controller = new AbortController();
	const { signal } = controller;
	const motion = matchMedia("(prefers-reduced-motion: reduce)");
	const paper = host.querySelector<HTMLElement>(".paper");
	const grip = host.querySelector<HTMLButtonElement>(".grip");
	const print = host.querySelector<HTMLButtonElement>(".face");
	const earlier = host.querySelector<HTMLButtonElement>(".earlier");
	const later = host.querySelector<HTMLButtonElement>(".later");
	const items = host.querySelector<HTMLElement>(".items");
	const date = host.querySelector("time");
	const content = host.querySelector<HTMLElement>(".receipt-content");
	const empty = host.querySelector("p");
	const status = host.querySelector<HTMLElement>("[role=status]");
	if (
		!paper ||
		!grip ||
		!print ||
		!earlier ||
		!later ||
		!items ||
		!date ||
		!content ||
		!empty ||
		!status
	)
		return () => {};

	let entries = journalReceipts();
	let before: string | undefined;
	let index = 0;
	let animation: Animation | undefined;
	let drag: { id: number; x: number; y: number } | undefined;
	let moved = false;

	const animate = (frames: Keyframe[], duration: number, easing: string) => {
		animation?.cancel();
		if (!motion.matches)
			animation = paper.animate(frames, { duration, easing });
	};

	const feed = () => {
		host.removeAttribute("data-torn");
		paper.inert = false;
		animate(
			[104, 61, 60, 23, 22, 0].map((y, i) => ({
				transform: `translateY(${y}%)`,
				offset: [0, 0.35, 0.42, 0.75, 0.82, 1][i],
			})),
			820,
			"steps(42, end)",
		);
	};

	const display = (at: number) => {
		const receipt = entries[at];
		if (!receipt || drag) return;
		index = at;
		date.dateTime = receipt.date;
		date.textContent = receipt.date;
		earlier.hidden = later.hidden = entries.length < 2;
		earlier.setAttribute("aria-disabled", String(at === entries.length - 1));
		later.setAttribute("aria-disabled", String(at === 0));
		empty.hidden = receipt.items.length !== 0;
		content.hidden = !empty.hidden;
		host.toggleAttribute("data-photos", Boolean(receipt.images?.length));
		renderReceipt(content, receipt);
		items.scrollTop = 0;
		status.textContent = `${receipt.date}，${receipt.items.length ? `${receipt.items.length} 条工作记录` : "尚未上传"}`;
		feed();
	};

	const tear = (transform: string, direction: number) => {
		if (paper.contains(document.activeElement))
			print.focus({ preventScroll: true });
		host.setAttribute("data-torn", "");
		paper.inert = true;
		animation?.cancel();
		const basket = host.querySelector(".basket");
		if (basket && !motion.matches) {
			const to = basket.getBoundingClientRect();
			const from = paper.getBoundingClientRect();
			// 纸张以底边中点旋转，从出纸口抬起后落到篓口。
			const x = to.left + to.width / 2 - from.left - from.width / 2;
			const y = to.top + to.height * 0.48 - from.bottom;
			animate(
				[
					{ transform, opacity: 1 },
					{
						transform: `translate(${direction * 9}px, -40px) rotate(${direction * 9}deg) scale(.88)`,
						opacity: 1,
						offset: 0.26,
					},
					{
						transform: `translate(${x * 0.84}px, -98px) rotate(19deg) scale(.24)`,
						opacity: 1,
						offset: 0.74,
					},
					{
						transform: `translate(${x}px, ${y}px) rotate(-10deg) scale(.08)`,
						opacity: 0,
					},
				],
				590,
				"ease-in-out",
			);
			basket.animate(
				[
					{ transform: "translateY(0)" },
					{ transform: "translateY(2px) rotate(4deg)" },
					{ transform: "translateY(0)" },
				],
				{ duration: 260, delay: 490 },
			);
		}
		status.textContent = entries[index].items.length
			? "小票已撕下，可在废纸篓查看或重新打印"
			: "小票已撕下，可以重新打印";
	};

	// 日期方向按时间先后排列，数据中下标 0 是最近一条。
	earlier.addEventListener("click", () => display(index + 1), { signal });
	later.addEventListener("click", () => display(index - 1), { signal });
	host.addEventListener(
		"keydown",
		(event) => {
			if (
				event.metaKey ||
				event.altKey ||
				event.ctrlKey ||
				(event.target instanceof Element && event.target.closest("dialog"))
			)
				return;
			if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
			event.preventDefault();
			display(index + (event.key === "ArrowLeft" ? 1 : -1));
		},
		{ signal },
	);
	print.addEventListener("click", () => display(index), { signal });
	grip.addEventListener(
		"click",
		(event) => {
			if (!moved || event.detail === 0) tear("none", -1);
		},
		{ signal },
	);

	// 有内容的正文保留滚动和选取，拖动票头、条码或空白票面模拟撕票。
	paper.addEventListener(
		"pointerdown",
		(event) => {
			if (
				!event.isPrimary ||
				event.button !== 0 ||
				!(event.target instanceof Element)
			)
				return;
			if (
				event.target.closest(".dates, .receipt-content") ||
				(items.contains(event.target) && !content.hidden)
			)
				return;
			animation?.cancel();
			drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
			moved = false;
			const target = grip.contains(event.target) ? grip : paper;
			target.setPointerCapture(event.pointerId);
		},
		{ signal },
	);
	paper.addEventListener(
		"pointermove",
		(event) => {
			if (event.pointerId !== drag?.id) return;
			const x = event.clientX - drag.x;
			const y = event.clientY - drag.y;
			if (Math.hypot(x, y) < 4) return;
			moved = true;
			paper.setAttribute("data-dragging", "");
			if (!motion.matches) {
				const tilt = Math.max(-9, Math.min(9, x * 0.115));
				const lift = Math.max(-16, Math.min(12, y * 0.25));
				paper.style.transform = `translate(${tilt}px, ${lift}px) rotate(${tilt}deg)`;
			}
		},
		{ signal },
	);
	const release = (event: PointerEvent) => {
		if (event.pointerId !== drag?.id) return;
		const x = event.clientX - drag.x;
		const y = event.clientY - drag.y;
		drag = undefined;
		paper.removeAttribute("data-dragging");
		const from = paper.style.transform || "none";
		paper.style.removeProperty("transform");
		if (event.type === "pointerup" && Math.hypot(x, y) >= 52) {
			moved = true;
			tear(from, x > 0 ? 1 : -1);
		} else if (moved) {
			animate(
				[{ transform: from }, { transform: "none" }],
				330,
				"cubic-bezier(.2,1.45,.4,1)",
			);
		}
	};
	paper.addEventListener("pointerup", release, { signal });
	paper.addEventListener("pointercancel", release, { signal });
	paper.addEventListener("lostpointercapture", release, { signal });

	const bounds = new ResizeObserver(() => {
		items.tabIndex = items.scrollHeight > items.clientHeight ? 0 : -1;
	});
	bounds.observe(items);
	bounds.observe(content);
	motion.addEventListener("change", () => animation?.cancel(), { signal });
	// 接口有内容时只打印一次。超时、离线或纯静态站点均使用构建时的公开记录。
	const load = async (cursor?: string) => {
		const endpoint = host.dataset.endpoint;
		if (!endpoint) return;
		const url = new URL(endpoint, location.href);
		if (cursor) url.searchParams.set("before", cursor);
		const response = await fetch(url, {
			signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]),
			credentials: "omit",
			headers: { Accept: "application/json" },
		});
		if (
			!response.ok ||
			!response.headers.get("content-type")?.includes("application/json")
		)
			return;
		const data = await response.json();
		const remote = receipts(data?.entries);
		if (remote.length) {
			entries = cursor
				? [...entries, ...remote.filter((item) => item.date < cursor)]
				: remote;
			earlier.setAttribute(
				"aria-disabled",
				String(index === entries.length - 1),
			);
			earlier.hidden = later.hidden = entries.length < 2;
		}
		before =
			data.nextBefore &&
			data.nextBefore === remote.at(-1)?.date &&
			(!cursor || data.nextBefore < cursor)
				? data.nextBefore
				: undefined;
	};
	mountReceiptBasket(host, signal, () => ({ entries, before }), load);
	host.inert = true;
	host.setAttribute("aria-busy", "true");
	void load()
		.catch(() => {})
		.finally(() => {
			host.inert = false;
			host.removeAttribute("aria-busy");
			if (!signal.aborted) display(0);
		});
	return () => {
		controller.abort();
		animation?.cancel();
		bounds.disconnect();
	};
}
