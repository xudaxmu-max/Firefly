import type { VisitorStats } from "./visits";

type Device = VisitorStats["devices"][number]["device"];
type Daily = VisitorStats["daily"][number];
type Stats = Pick<VisitorStats, "today" | "daily"> &
	Partial<Pick<VisitorStats, "devices">>;
type Bucket = { label: string; range: string; visits: number };

const devices: Record<Device, string> = {
	desktop: "电脑",
	mobile: "手机",
	tablet: "平板",
	other: "其他",
};

const dayMs = 86400000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const digits = new Intl.NumberFormat("zh-CN");
const short = new Intl.NumberFormat("zh-CN", {
	notation: "compact",
	maximumFractionDigits: 1,
});

function validCount(row: Daily): boolean {
	if (
		typeof row?.day !== "string" ||
		!Number.isSafeInteger(row.visits) ||
		row.visits < 0
	)
		return false;
	const time = Date.parse(`${row.day}T00:00:00Z`);
	return Number.isFinite(time) && iso(time) === row.day;
}

// 站点日期已按 Asia/Shanghai 划分，周一为周首，当前周或月只计至今天。
export function groupVisits(stats: Stats, mode: number): Bucket[] {
	const end = Date.parse(`${stats.today}T00:00:00Z`);
	if (
		!Number.isFinite(end) ||
		iso(end) !== stats.today ||
		!Array.isArray(stats.daily) ||
		(stats.devices !== undefined && !Array.isArray(stats.devices))
	)
		return [];
	const today = new Date(end);
	const monday = end - ((today.getUTCDay() + 6) % 7) * dayMs;
	const start = iso(
		mode === 0
			? end - 6 * dayMs
			: mode === 1
				? monday - 35 * dayMs
				: Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 5, 1),
	);
	const range = `${start} 至 ${stats.today}`;
	const counts: Record<Device, number> = {
		desktop: 0,
		mobile: 0,
		tablet: 0,
		other: 0,
	};
	// 以每天的原始总数为准，未记录访问端的历史访问只计入“其他”。
	const remaining = new Map<string, number>();
	for (const row of stats.daily) {
		if (!validCount(row)) return [];
		if (row.day < start || row.day > stats.today) continue;
		remaining.set(row.day, (remaining.get(row.day) ?? 0) + row.visits);
	}
	for (const row of stats.devices ?? []) {
		if (!validCount(row)) return [];
		if (row.day < start || row.day > stats.today) continue;
		const rest = (remaining.get(row.day) ?? 0) - row.visits;
		if (rest < 0) return [];
		remaining.set(row.day, rest);
		const device = Object.hasOwn(devices, row.device) ? row.device : "other";
		counts[device] += row.visits;
	}
	for (const visits of remaining.values()) counts.other += visits;
	return (Object.keys(devices) as Device[]).map((device) => ({
		label: devices[device],
		range,
		visits: counts[device],
	}));
}

function paint(
	canvas: HTMLCanvasElement,
	buckets: Bucket[],
	values: HTMLElement[],
	animated: boolean,
) {
	const ctx = canvas.getContext("2d");
	const width = canvas.clientWidth;
	const height = canvas.clientHeight;
	if (!ctx || !width || !height) return;
	const scale = Math.min(window.devicePixelRatio || 1, 2);
	const layer = document.createElement("canvas");
	const base = layer.getContext("2d");
	if (!base) return;
	canvas.width = layer.width = Math.round(width * scale);
	canvas.height = layer.height = Math.round(height * scale);
	base.scale(scale, scale);
	ctx.scale(scale, scale);
	const dark = document.documentElement.classList.contains("dark");
	const palette = dark
		? ["#8e75ec", "#b2a2ff", "#cdbeff", "#ece3ff"]
		: ["#5634a7", "#8965dd", "#7852ce", "#ac8bee"];
	const slot = width / buckets.length;
	const tube = slot * 0.54;
	const step = Math.min(3, Math.max(2.35, tube / 24));
	const max = Math.max(1, ...buckets.map((bucket) => bucket.visits));
	const grains: {
		x: number;
		y: number;
		r: number;
		color: string;
		start: number;
		duration: number;
	}[] = [];
	const levels = buckets.map(({ visits }, index) => {
		const left = slot * (index + 0.5) - tube / 2;
		const level = visits ? Math.max(step, ((height - 32) * visits) / max) : 0;
		const glass = base.createLinearGradient(left, 0, left + tube, 0);
		glass.addColorStop(0, dark ? "#ffffff0d" : "#725a9c15");
		glass.addColorStop(0.5, dark ? "#ffffff04" : "#725a9c08");
		glass.addColorStop(1, dark ? "#ffffff0b" : "#725a9c12");
		base.fillStyle = glass;
		base.beginPath();
		base.roundRect(left, 0, tube, height, [
			Math.min(10, tube / 3),
			Math.min(10, tube / 3),
			2,
			2,
		]);
		base.fill();
		base.fillStyle = dark ? "#ffffff0e" : "#43206f16";
		// 每隔一行错开半个粒径。落定的颗粒只绘一次，不再参与后续帧的重绘。
		for (let row = 0; row * step * 0.87 < height - 2; row++) {
			const rise = step * (0.5 + row * 0.87);
			for (let dx = step * (0.5 + (row % 2) / 2); dx < tube - 1; dx += step) {
				const x = left + dx;
				const y = height - rise;
				const edge = Math.abs(dx / tube - 0.5) * 2;
				if (
					!level ||
					rise > level + 1.2 - Math.min(4, level / 10) * edge ** 2
				) {
					if (y > 8 || edge < 0.8) base.fillRect(x - 0.55, y - 0.55, 1.1, 1.1);
					continue;
				}
				const duration = 340 * Math.sqrt(y / height);
				grains.push({
					x,
					y,
					r: step * (0.27 + Math.random() * 0.16),
					color: palette[Math.floor(Math.random() * palette.length)],
					start:
						350 +
						index * 33 +
						Math.min(1, rise / level) * 780 -
						duration +
						Math.random() * 36,
					duration,
				});
			}
		}
		return level;
	});

	let frame = 0;
	const start = performance.now();
	const render = (now: number) => {
		const elapsed = animated ? now - start : Number.POSITIVE_INFINITY;
		ctx.clearRect(0, 0, width, height);
		for (let i = grains.length - 1; i >= 0; i--) {
			const grain = grains[i];
			const progress = (elapsed - grain.start) / grain.duration;
			if (progress < 0) continue;
			const landed = progress >= 1;
			const target = landed ? base : ctx;
			target.fillStyle = grain.color;
			target.beginPath();
			target.arc(
				grain.x,
				landed ? grain.y : grain.y * progress ** 2,
				grain.r,
				0,
				Math.PI * 2,
			);
			target.fill();
			if (landed) {
				grains[i] = grains[grains.length - 1];
				grains.pop();
			}
		}
		ctx.globalCompositeOperation = "destination-over";
		ctx.drawImage(layer, 0, 0, width, height);
		ctx.globalCompositeOperation = "source-over";
		levels.forEach((level, i) => {
			const progress = Math.min(1, Math.max(0, (elapsed - 350 - i * 33) / 780));
			values[i].style.transform = `translateY(-${level * progress}px)`;
		});
		if (grains.length) frame = requestAnimationFrame(render);
	};
	render(start);
	return () => cancelAnimationFrame(frame);
}

export class ParticleChart extends HTMLElement {
	// 首次升级之前，数据可能已由父组件写到这个 DOM 节点上。
	declare stats?: Stats | null;
	private cleanup?: () => void;

	connectedCallback(): void {
		const canvas = this.querySelector("canvas");
		const summary = this.querySelector("[data-summary]");
		const message = this.querySelector("p");
		const list = this.querySelector("ol");
		if (!canvas || !message || !list) return;
		const buttons = Array.from(this.querySelectorAll("button"));
		const items = Array.from(list.querySelectorAll("li"));
		const values = Array.from(list.querySelectorAll("b"));
		const labels = Array.from(list.querySelectorAll("span"));
		const controller = new AbortController();
		const { signal } = controller;
		const motion = matchMedia("(prefers-reduced-motion: reduce)");
		let mode = 0;
		let buckets: Bucket[] = [];
		let visible = false;
		let fresh = true;
		let width = 0;
		let height = 0;
		let stop: (() => void) | undefined;
		const draw = () => {
			stop?.();
			if (!visible || document.hidden || !buckets.length) return;
			width = canvas.clientWidth;
			height = canvas.clientHeight;
			if (!width || !height) return;
			stop = paint(canvas, buckets, values, fresh && !motion.matches);
			fresh = false;
		};
		const update = () => {
			buckets = this.stats ? groupVisits(this.stats, mode) : [];
			const ready = buckets.length > 0;
			if (summary) {
				const visits = buckets.reduce((sum, item) => sum + item.visits, 0);
				summary.textContent = ready
					? `${buckets[0].range}，共 ${digits.format(visits)} 次访问`
					: "";
			}
			list.hidden = !ready;
			canvas.style.visibility = ready ? "visible" : "hidden";
			message.hidden = ready;
			message.textContent =
				this.stats === undefined ? "正在读取访问数据…" : "访问统计暂不可用";
			buttons.forEach((button, i) => {
				button.disabled = !ready;
				button.setAttribute("aria-pressed", String(i === mode));
			});
			items.forEach((item, i) => {
				const bucket = buckets[i];
				item.hidden = !bucket;
				if (!bucket) return;
				const info =
					bucket.label === devices.other ? "（含未记录访问端的历史访问）" : "";
				const description = `${bucket.label}${info}，${bucket.range}，${digits.format(bucket.visits)} 次访问`;
				item.title = description;
				item.setAttribute("aria-label", description);
				values[i].textContent = short.format(bucket.visits);
				labels[i].textContent = bucket.label;
			});
			fresh = true;
			draw();
		};
		buttons.forEach((button, i) => {
			button.addEventListener(
				"keydown",
				(event) => {
					if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key))
						return;
					event.preventDefault();
					const next =
						event.key === "Home"
							? 0
							: event.key === "End"
								? buttons.length - 1
								: (i + (event.key === "ArrowLeft" ? -1 : 1) + buttons.length) %
									buttons.length;
					buttons[next].focus();
					buttons[next].click();
				},
				{ signal },
			);
			button.addEventListener(
				"click",
				() => {
					if (mode === i) return;
					mode = i;
					update();
				},
				{ signal },
			);
		});
		this.addEventListener(
			"visitor-stats",
			(event) => {
				this.stats = (event as CustomEvent<Stats | null>).detail;
				update();
			},
			{ signal },
		);
		const viewport = new IntersectionObserver(([entry]) => {
			visible = entry.isIntersecting;
			draw();
		});
		viewport.observe(this);
		const resize = new ResizeObserver(() => {
			if (canvas.clientWidth !== width || canvas.clientHeight !== height)
				draw();
		});
		resize.observe(canvas);
		let dark = document.documentElement.classList.contains("dark");
		const theme = new MutationObserver(() => {
			const next = document.documentElement.classList.contains("dark");
			if (next === dark) return;
			dark = next;
			draw();
		});
		theme.observe(document.documentElement, { attributeFilter: ["class"] });
		document.addEventListener("visibilitychange", draw, { signal });
		motion.addEventListener("change", draw, { signal });
		update();
		this.cleanup = () => {
			stop?.();
			controller.abort();
			viewport.disconnect();
			resize.disconnect();
			theme.disconnect();
		};
	}

	disconnectedCallback(): void {
		this.cleanup?.();
		this.cleanup = undefined;
	}
}
