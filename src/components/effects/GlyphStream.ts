const step = 14;
const columns = 36;
const size = step * columns;
const capacity = 44;
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const editable =
	'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"]';
const excluded = `${editable}, dialog, [role="dialog"], [aria-modal="true"], [popover], [data-floating-panel], .floating-toc-panel, #discovery-results, .fancybox__container`;

type Point = { x: number; y: number };
type Drop = Point & {
	at: number;
	life: number;
	radius: number;
	dx: number;
	dy: number;
	burst?: boolean;
};

const clamp = (value: number) => Math.min(1, Math.max(0, value));

// 画布跟随轨迹移动，网格却固定在视口坐标上。每帧只处理液滴附近的格子。
function renderer(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) {
	const ratio = Math.min(devicePixelRatio || 1, 2);
	canvas.width = canvas.height = Math.round(size * ratio);
	canvas.style.width = canvas.style.height = `${size}px`;
	ctx.scale(ratio, ratio);
	ctx.font = "600 8px ui-monospace, Menlo, Consolas, monospace";
	ctx.textAlign = "center";
	ctx.textBaseline = "middle";
	const alpha = new Float32Array(columns * columns);
	const tint = new Float32Array(alpha.length);
	const active: number[] = [];

	return (drops: Drop[], now: number) => {
		let minX = Number.POSITIVE_INFINITY;
		let maxX = Number.NEGATIVE_INFINITY;
		let minY = Number.POSITIVE_INFINITY;
		let maxY = Number.NEGATIVE_INFINITY;
		for (const p of drops) {
			minX = Math.min(minX, p.x);
			maxX = Math.max(maxX, p.x);
			minY = Math.min(minY, p.y);
			maxY = Math.max(maxY, p.y);
		}
		const left = Math.floor((minX + maxX - size) / (step * 2)) * step;
		const top = Math.floor((minY + maxY - size) / (step * 2)) * step;
		canvas.style.transform = `translate3d(${left}px, ${top}px, 0)`;
		canvas.hidden = false;
		ctx.clearRect(0, 0, size, size);
		active.length = 0;
		alpha.fill(0);

		for (const [index, p] of drops.entries()) {
			// 快划时限制尾迹长度，让较早的格子在移出缓存前就渐隐。
			const age = p.burst ? 0 : (drops.length - 1 - index) / capacity;
			const t = Math.max(age ** 1.4, clamp((now - p.at) / p.life));
			const travel = p.burst ? 1 - (1 - t) ** 3 : Math.sin((t * Math.PI) / 2);
			const x = p.x + p.dx * travel - left;
			const y = p.y + p.dy * travel - top + (p.burst ? 15 : 5) * t ** 2;
			const r = p.radius * (1 - 0.55 * t);
			const reach = r + 6;
			const fade = 1 - t ** 1.35;
			for (
				let row = Math.floor((y - reach) / step);
				row <= (y + reach) / step;
				row++
			) {
				if (row < 0 || row >= columns) continue;
				for (
					let col = Math.floor((x - reach) / step);
					col <= (x + reach) / step;
					col++
				) {
					if (col < 0 || col >= columns) continue;
					const i = row * columns + col;
					const dy = (row + 0.5) * step - y;
					const d = Math.hypot((col + 0.5) * step - x, dy);
					const strength = clamp((reach - d) / 11) * fade;
					if (strength <= alpha[i]) continue;
					if (!alpha[i]) active.push(i);
					alpha[i] = strength;
					tint[i] = clamp(t * 1.25 - (0.12 * dy) / r);
				}
			}
		}

		const dark = document.documentElement.classList.contains("dark");
		const ink = dark ? "#000" : "#fff";
		for (const i of active) {
			const x = (i % columns) * step;
			const y = Math.floor(i / columns) * step;
			const fade = Math.round(tint[i] * 96);
			const gray = dark ? 255 - fade : fade;
			const a = alpha[i];
			ctx.globalAlpha = a * 0.8;
			ctx.fillStyle = `rgb(${gray} ${gray} ${gray})`;
			ctx.beginPath();
			ctx.roundRect(x + 1, y + 1, 12, 12, 2.4);
			ctx.fill();
			if (a < 0.18) continue;
			const seed =
				((x + left) * 17123) ^
				((y + top) * 3877) ^
				(Math.floor(now / 132) * 137);
			ctx.globalAlpha = a * 0.92;
			ctx.fillStyle = ink;
			ctx.fillText(alphabet[Math.abs(seed) % alphabet.length], x + 7, y + 7.5);
		}
	};
}

export function mountGlyphStream(
	canvas: HTMLCanvasElement,
): (() => void) | undefined {
	const ctx = canvas.getContext("2d");
	if (!ctx) return;
	const motion = matchMedia(
		"(any-pointer: fine) and (prefers-reduced-motion: no-preference)",
	);
	const controller = new AbortController();
	const options = { passive: true, signal: controller.signal };
	const drops: Drop[] = [];
	let paint: ReturnType<typeof renderer> | undefined;
	let pointer: Point | undefined;
	let head: Point | undefined;
	let frame = 0;
	let previous = 0;
	let wheelAt = Number.NEGATIVE_INFINITY;

	function reset() {
		cancelAnimationFrame(frame);
		frame = 0;
		drops.length = 0;
		head = pointer = undefined;
		canvas.hidden = true;
	}

	function blocked(event: MouseEvent) {
		if (
			!motion.matches ||
			document.hidden ||
			!(event.target instanceof Element) ||
			event.target.closest(excluded) ||
			document.activeElement?.closest(editable) ||
			window.getSelection()?.isCollapsed === false
		) {
			if (pointer || frame) reset();
			return true;
		}
		return false;
	}

	const wake = () => {
		if (!frame) frame = requestAnimationFrame(tick);
	};

	function tick(now: number) {
		frame = 0;
		const dt = Math.min(32, Math.max(8, now - previous));
		previous = now;
		if (head && pointer) {
			const dx = pointer.x - head.x;
			const dy = pointer.y - head.y;
			const distance = Math.hypot(dx, dy);
			if (distance > 0.7) {
				// 随速度增宽，短距离插值避免快划时断流。横向漂移让尾部自然收束。
				const advance = (1 - Math.exp(-dt / 28)) * distance;
				const speed = clamp(advance / dt / 1.8);
				const count = Math.ceil(advance / 10);
				const ux = dx / distance;
				const uy = dy / distance;
				for (let i = 1; i <= count; i++) {
					const along = (advance * i) / count;
					const sway = Math.sin((now + along) / 51) * 10;
					drops.push({
						x: head.x + ux * along,
						y: head.y + uy * along,
						dx: ux * speed * 30 - uy * sway,
						dy: uy * speed * 30 + ux * sway,
						radius: 9 + speed * 18,
						life: 330 + speed * 225,
						at: now,
					});
				}
				head.x += ux * advance;
				head.y += uy * advance;
			}
		}
		for (let i = drops.length - 1; i >= 0; i--) {
			if (now - drops[i].at >= drops[i].life) drops.splice(i, 1);
		}
		if (!drops.length) {
			canvas.hidden = true;
			return;
		}
		if (drops.length > capacity) drops.splice(0, drops.length - capacity);
		paint?.(drops, now);
		wake();
	}

	const point = (event: MouseEvent) => {
		const p = { x: event.clientX, y: event.clientY };
		if (pointer && Math.hypot(pointer.x - p.x, pointer.y - p.y) > 350) reset();
		pointer = p;
		paint ??= renderer(canvas, ctx);
		return p;
	};

	window.addEventListener(
		"pointermove",
		(event) => {
			if (event.pointerType !== "mouse" || blocked(event)) return;
			const p = point(event);
			if (!head) {
				head = { ...p };
				drops.push({
					...p,
					dx: 0,
					dy: 0,
					radius: 10,
					life: 260,
					at: performance.now(),
				});
			}
			wake();
		},
		options,
	);

	window.addEventListener(
		"pointerdown",
		(event) => {
			if (event.pointerType !== "mouse" || event.button !== 0 || blocked(event))
				return;
			const p = point(event);
			const now = performance.now();
			for (let i = 0; i < 12; i++) {
				const angle = (Math.PI * i) / 6 + now * 0.004;
				const length = i % 2 ? 55 : 34;
				drops.push({
					...p,
					dx: Math.cos(angle) * length,
					dy: Math.sin(angle) * length,
					radius: 15,
					life: 450,
					at: now,
					burst: true,
				});
			}
			wake();
		},
		options,
	);

	window.addEventListener(
		"wheel",
		(event) => {
			if (event.ctrlKey || event.metaKey || blocked(event)) return;
			const now = performance.now();
			const distance = Math.hypot(event.deltaX, event.deltaY);
			if (!distance || now - wheelAt < 115) return;
			wheelAt = now;
			const p = pointer ?? point(event);
			for (const scale of [10, 32]) {
				drops.push({
					...p,
					dx: (-event.deltaX * scale) / distance,
					dy: (-event.deltaY * scale) / distance,
					radius: 12,
					life: 260,
					at: now,
				});
			}
			wake();
		},
		options,
	);

	document.addEventListener(
		"selectionchange",
		() => {
			if (window.getSelection()?.isCollapsed === false) reset();
		},
		options,
	);
	document.addEventListener(
		"focusin",
		(e) => {
			if (e.target instanceof Element && e.target.closest(excluded)) reset();
		},
		options,
	);
	document.addEventListener("visibilitychange", reset, options);
	document.addEventListener("swup:content:replace", reset, options);
	window.addEventListener("blur", reset, options);
	motion.addEventListener("change", reset, options);
	return () => {
		controller.abort();
		reset();
	};
}
