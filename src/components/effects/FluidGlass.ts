const clamp = (n: number) => Math.min(1, Math.max(0, n));
const glow = (distance: number, width: number) =>
	Math.exp(-((distance / width) ** 2));

// 环管的横截面是圆。由斯涅尔定律计算光线穿过两侧界面后的偏角，
// 再与后方文字平面相交。三种折射率分别给出 RGB 的采样位置。
function bend(s: number, depth: number, index: number) {
	const angle = 2 * (Math.asin(s) - Math.asin(s / index));
	return (s - depth * Math.sin(angle)) / Math.max(0.16, Math.cos(angle));
}

// 几何只随尺寸变化。缓存采样偏移、反射和透射率，避免移动时反复求交。
function makeLens(radius: number, stride: number) {
	const side = radius * 2;
	const rays = new Float32Array(side * side * 5);
	for (let y = 0, i = 0; y < side; y++) {
		for (let x = 0; x < side; x++, i += 5) {
			const u = (x + 0.5 - radius) / radius;
			const v = (y + 0.5 - radius) / radius;
			// 斜置的圆环投影，内圈比外轮廓更扁。
			const d = Math.hypot(u, v);
			const tilt = (0.48 * u + 0.877 * v) / (d || 1);
			const center = 0.664 - 0.068 * tilt ** 2;
			const tube = 0.31 + 0.025 * tilt ** 2;
			const s = (d - center) / tube;
			if (Math.abs(s) >= 1) continue;

			const depth = 1.43 + 0.36 * tilt;
			for (let c = 0; c < 3; c++) {
				const t = bend(s, depth, 1.245 + c * 0.014);
				const scale = (center + tube * t) / d;
				const sx = Math.round(radius + u * scale * radius - 0.5);
				const sy = Math.round(radius + v * scale * radius - 0.5);
				rays[i + c] = sy * stride + sx;
			}

			// 影棚长条光源在弧面上的倒影、两侧菲涅耳高光与内沿暗带。
			const light = (-0.64 * u - 0.77 * v) / d;
			const rim = Math.abs(s);
			const edge = glow(rim - 0.955, 0.039);
			const ribbon = s + 0.06 + 0.21 * tilt + 0.16 * u;
			const sheen =
				(0.22 + 0.57 * light ** 2) * edge +
				(0.09 + 0.69 * clamp(0.53 + (0.63 * v - 0.33 * u) / d)) *
					glow(ribbon, 0.118) +
				0.35 * clamp(light) * glow(s - 0.78, 0.044) +
				0.15 * glow(s + 0.68, 0.026) +
				0.18 * glow(rim - 0.91, 0.13) +
				0.14 * glow(ribbon, 0.17) +
				0.026;
			const coverage = clamp((1 - rim) * tube * radius);
			const reflection = clamp(sheen) * coverage;
			rays[i + 3] = reflection * 255;
			rays[i + 4] = (1 - reflection) * (1 - 0.46 * rim ** 5);
		}
	}
	return rays;
}

function renderScene(canvas: HTMLCanvasElement, name: string, ink: string) {
	const ctx = canvas.getContext("2d");
	if (!ctx || !canvas.clientWidth || !canvas.clientHeight) return;
	const ratio = Math.min(
		devicePixelRatio,
		2,
		2200 / canvas.clientWidth,
		700 / canvas.clientHeight,
	);
	canvas.width = Math.round(canvas.clientWidth * ratio);
	canvas.height = Math.round(canvas.clientHeight * ratio);
	const { width, height } = canvas;
	const radius = Math.round(Math.min(height * 0.27, width * 0.09));
	const side = 2 * radius;
	const font = (size: number) => {
		ctx.font = `700 ${size}px "Helvetica Neue", Arial, sans-serif`;
		ctx.letterSpacing = `${-0.04 * size}px`;
	};
	font(100);
	font((width * 68) / ctx.measureText(name).width);
	const bounds = ctx.measureText(name);
	ctx.fillStyle = ink;
	ctx.fillText(
		name,
		(width - bounds.actualBoundingBoxRight + bounds.actualBoundingBoxLeft) / 2,
		(height +
			bounds.actualBoundingBoxAscent -
			bounds.actualBoundingBoxDescent) /
			2,
	);

	const text = ctx.getImageData(0, 0, width, height);
	const original = new Uint32Array(text.data.buffer);
	const lens = ctx.createImageData(side, side);
	const output = new Uint32Array(lens.data.buffer);
	const rays = makeLens(radius, width);
	const dark = document.documentElement.classList.contains("dark");
	let left = 0;
	let top = 0;

	// 只复原旧位置和绘制新位置。透明处保留页面底色，玻璃内的字完全来自折射采样。
	return (x: number, y: number) => {
		ctx.putImageData(text, 0, 0, left, top, side, side);
		left = Math.round(x * width) - radius;
		top = Math.round(y * height) - radius;
		const base = top * width + left;
		for (let row = 0, p = 0; row < side; row++) {
			for (let col = 0; col < side; col++, p++) {
				const i = p * 5;
				const shine = rays[i + 3];
				if (!shine) {
					output[p] = original[base + row * width + col];
					continue;
				}
				const trans = rays[i + 4];
				const r =
					shine * 0.94 + (text.data[4 * (base + rays[i]) + 3] || 0) * trans;
				const g =
					shine * 0.97 + (text.data[4 * (base + rays[i + 1]) + 3] || 0) * trans;
				const b =
					shine + (text.data[4 * (base + rays[i + 2]) + 3] || 0) * trans;
				const a = Math.max(r, g, b);
				const k = 250 / a;
				const offset = p * 4;
				lens.data[offset] = dark ? r * k : 255 - b * k;
				lens.data[offset + 1] = dark ? g * k : 255 - g * k;
				lens.data[offset + 2] = dark ? b * k : 255 - r * k;
				lens.data[offset + 3] = a;
			}
		}
		ctx.putImageData(lens, left, top);
	};
}

export class FluidGlass extends HTMLElement {
	private cleanup?: () => void;

	connectedCallback(): void {
		const canvas = this.querySelector("canvas");
		const name = this.querySelector("span")?.textContent;
		if (!canvas || !name) return;
		const motion = matchMedia("(prefers-reduced-motion: reduce)");
		const events = new AbortController();
		const { signal } = events;
		const rest = { x: 0.88, y: 0.63 };
		let target = rest;
		let { x, y } = rest;
		let draw: ReturnType<typeof renderScene>;
		let visible = false;
		let dirty = true;
		let frame = 0;
		let last = 0;

		const request = () => {
			if (visible && !document.hidden && !frame)
				frame = requestAnimationFrame(paint);
		};
		const paint = (now: number) => {
			frame = 0;
			if (!visible || document.hidden) return;
			if (dirty) {
				// 切换主题时 color 可能仍处于过渡帧，直接读取目标主题的色值。
				const style = getComputedStyle(this);
				draw = renderScene(
					canvas,
					name,
					style.getPropertyValue("--ink").trim() || style.color,
				);
				dirty = false;
			}
			if (!draw) return;
			const dt = Math.min(40, now - last);
			last = now;
			const ease = motion.matches ? 1 : 1 - Math.exp(-dt / 93);
			x += (target.x - x) * ease;
			y += (target.y - y) * ease;
			draw(x, y);
			this.setAttribute("data-ready", "");
			if (Math.abs(target.x - x) + Math.abs(target.y - y) > 0.0006) request();
		};
		const reset = () => {
			target = rest;
			request();
		};
		this.addEventListener(
			"pointermove",
			(e) => {
				if (motion.matches || e.pointerType === "touch") return;
				const box = this.getBoundingClientRect();
				target = {
					x: clamp((e.clientX - box.left) / box.width),
					y: clamp((e.clientY - box.top) / box.height),
				};
				request();
			},
			{ signal },
		);
		this.addEventListener("pointerleave", reset, { signal });
		motion.addEventListener("change", reset, { signal });
		document.addEventListener("visibilitychange", request, { signal });

		const observer = new IntersectionObserver(([entry]) => {
			visible = entry.isIntersecting;
			if (visible) request();
		});
		observer.observe(this);
		const invalidate = () => {
			dirty = true;
			request();
		};
		const resize = new ResizeObserver(invalidate);
		resize.observe(this);
		let dark = document.documentElement.classList.contains("dark");
		const theme = new MutationObserver(() => {
			const current = document.documentElement.classList.contains("dark");
			if (current === dark) return;
			dark = current;
			invalidate();
		});
		theme.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ["class"],
		});

		this.cleanup = () => {
			events.abort();
			cancelAnimationFrame(frame);
			observer.disconnect();
			resize.disconnect();
			theme.disconnect();
			draw = undefined;
		};
	}

	disconnectedCallback(): void {
		this.cleanup?.();
		this.cleanup = undefined;
	}
}
