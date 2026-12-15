import { loadHostedPhotos } from "@/components/pages/gallery/hosted-photos";

// React Bits Flex Carousel 的液态边缘。把位移图固定在视口上，
// 照片经过两侧时逐渐弯曲，正中的图像和文字保持清晰。
function createLens() {
	const canvas = document.createElement("canvas");
	canvas.width = 512;
	canvas.height = 184;
	const ctx = canvas.getContext("2d");
	if (!ctx) return;
	const map = ctx.createImageData(canvas.width, canvas.height);
	for (let y = 0; y < map.height; y++) {
		const v = (2 * y) / map.height - 1;
		for (let x = 0; x < map.width; x++) {
			const u = (2 * x) / map.width - 1;
			const t = Math.min(1, Math.max(0, (Math.abs(u) - 0.31) / 0.69));
			const lift = t * t * (3 - 2 * t) * Math.sign(u);
			const i = (y * map.width + x) * 4;
			map.data[i] = 128 + 38 * v * t;
			map.data[i + 1] = 128 + 110 * lift - 33 * t * v;
			map.data[i + 3] = 255;
		}
	}
	ctx.putImageData(map, 0, 0);
	return canvas.toDataURL();
}

let lens: string | undefined;

export class FlexCarousel extends HTMLElement {
	private cleanup?: () => void;
	private selected?: HTMLAnchorElement;

	connectedCallback(): void {
		const desktop = matchMedia("(min-width: 64rem)");
		const sync = () => {
			stop?.();
			stop = desktop.matches ? this.mount() : undefined;
		};
		let stop: (() => void) | undefined;
		sync();
		const stopLoading = loadHostedPhotos(this, ".strip", sync);
		desktop.addEventListener("change", sync);
		this.cleanup = () => {
			stopLoading?.();
			desktop.removeEventListener("change", sync);
			stop?.();
		};
	}

	disconnectedCallback(): void {
		this.cleanup?.();
		this.selected = undefined;
	}

	private mount(): (() => void) | undefined {
		const strip = this.querySelector<HTMLElement>(".strip");
		const map = this.querySelector("feImage");
		const distortion = this.querySelector("feDisplacementMap");
		lens ??= createLens();
		if (!strip || !map || !distortion || !lens) return;
		const photos = Array.from(strip.querySelectorAll("a"));
		const count = photos.length;
		if (!count) return;
		const reduced = matchMedia("(prefers-reduced-motion: reduce)");
		const controller = new AbortController();
		const { signal } = controller;
		const wrap = (i: number, n: number) => ((i % n) + n) % n;
		const tiles = [...photos];
		// 补足两侧的可视范围，灯箱和键盘仍只访问原图。
		while (count > 1 && tiles.length < 5) {
			for (const photo of photos) {
				const copy = photo.cloneNode(true) as HTMLAnchorElement;
				copy.removeAttribute("data-fancybox");
				copy.setAttribute("aria-hidden", "true");
				strip.append(copy);
				tiles.push(copy);
			}
		}
		map.setAttribute("href", lens);
		let step = 1;
		const resize = new ResizeObserver(() => {
			step =
				photos[0].offsetWidth +
				Number.parseFloat(getComputedStyle(strip).columnGap);
			distortion.setAttribute("scale", String(strip.clientHeight * 0.34));
		});
		this.setAttribute("data-ready", "");
		strip.scrollLeft = 0;
		resize.observe(strip);

		// 尚未交互就显示合并后的最新一张，否则按原链接定位。
		const selected =
			this.selected ?? strip.querySelector<HTMLAnchorElement>("a:focus");
		let position = selected ? Math.max(0, photos.indexOf(selected)) : 0;
		let target = position;
		let current = -1;
		let frame = 0;
		let last = 0;
		const offset = (i: number) =>
			wrap(i - position + tiles.length / 2, tiles.length) - tiles.length / 2;
		const draw = () => {
			const active = wrap(Math.round(position), tiles.length);
			const index = active % count;
			const focus = strip.contains(document.activeElement);
			for (const [i, tile] of tiles.entries()) {
				tile.style.setProperty("--offset", String(offset(i)));
				tile.tabIndex = i === index ? 0 : -1;
				if (i === active) tile.setAttribute("aria-current", "true");
				else tile.removeAttribute("aria-current");
			}
			if (index === current) return;
			current = index;
			if (focus) photos[index].focus({ preventScroll: true });
		};
		const animate = (now: number) => {
			const elapsed = Math.min(50, now - last);
			last = now;
			position += (target - position) * (1 - Math.exp(-elapsed / 90));
			if (Math.abs(target - position) < 0.001 || reduced.matches)
				position = target;
			draw();
			frame = target === position ? 0 : requestAnimationFrame(animate);
		};
		const move = (to: number) => {
			if (count === 1) return;
			this.selected = photos[wrap(Math.round(to), count)];
			target = to;
			if (!frame) frame = requestAnimationFrame(animate);
		};
		draw();

		let pointer: { id: number; start: number; origin: number } | undefined;
		let dragged = false;
		strip.addEventListener(
			"pointerdown",
			(event) => {
				if (event.button || !event.isPrimary) return;
				this.selected = photos[current];
				if (count === 1) return;
				dragged = false;
				pointer = {
					id: event.pointerId,
					start: event.clientX,
					origin: position,
				};
			},
			{ signal },
		);
		strip.addEventListener(
			"pointermove",
			(event) => {
				if (pointer?.id !== event.pointerId) return;
				const dx = event.clientX - pointer.start;
				if (!dragged && Math.abs(dx) < 5) return;
				if (!dragged) {
					dragged = true;
					strip.setPointerCapture(event.pointerId);
					this.setAttribute("data-dragging", "");
				}
				cancelAnimationFrame(frame);
				frame = 0;
				position = pointer.origin - dx / step;
				draw();
			},
			{ signal },
		);
		const release = (event: PointerEvent) => {
			if (event.pointerId !== pointer?.id) return;
			pointer = undefined;
			this.removeAttribute("data-dragging");
			if (dragged) move(Math.round(position));
		};
		window.addEventListener("pointerup", release, { signal });
		window.addEventListener("pointercancel", release, { signal });
		strip.addEventListener(
			"click",
			(event) => {
				const link = (event.target as Element).closest("a");
				if (!link || event.ctrlKey || event.metaKey) return;
				const at = tiles.indexOf(link);
				if (dragged && event.detail) {
					event.preventDefault();
					event.stopPropagation();
					return;
				}
				if (event.detail && (at >= count || at !== current)) {
					event.preventDefault();
					event.stopPropagation();
					if (at % count === current) photos[current].click();
					else move(Math.round(position + offset(at)));
				}
			},
			{ signal },
		);
		strip.addEventListener(
			"keydown",
			(event) => {
				if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
				event.preventDefault();
				move(Math.round(target) + (event.key === "ArrowRight" ? 1 : -1));
			},
			{ signal },
		);
		let wheelTimer = 0;
		strip.addEventListener(
			"wheel",
			(event) => {
				if (event.ctrlKey || Math.abs(event.deltaX) <= Math.abs(event.deltaY))
					return;
				event.preventDefault();
				move(target + event.deltaX / step);
				clearTimeout(wheelTimer);
				wheelTimer = window.setTimeout(() => move(Math.round(target)), 125);
			},
			{ passive: false, signal },
		);

		return () => {
			controller.abort();
			resize.disconnect();
			clearTimeout(wheelTimer);
			cancelAnimationFrame(frame);
			for (const tile of tiles.slice(count)) tile.remove();
			for (const photo of photos) {
				photo.removeAttribute("tabindex");
				photo.removeAttribute("aria-current");
				photo.style.removeProperty("--offset");
			}
			this.removeAttribute("data-ready");
			this.removeAttribute("data-dragging");
		};
	}
}
