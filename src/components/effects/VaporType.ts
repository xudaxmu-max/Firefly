const hold = 2400;
const dissolve = 2000;
const condense = 1800;
const overlap = 0.6;
const arrival = dissolve * (1 - overlap);
const duration = arrival + condense;
const vapor = "#B19EEF";

// 只读取字形蒙版一次。清晰的文字由 HTML 保留，Canvas 仅绘制正在飘动的部分。
function sampleWord(word: HTMLSpanElement, fontSize: number) {
	const style = getComputedStyle(word);
	const width = word.offsetWidth;
	const height = word.offsetHeight;
	const mask = document.createElement("canvas");
	mask.width = width;
	mask.height = height;
	const ctx = mask.getContext("2d", { willReadFrequently: true });
	if (!ctx || !width || !height) return { width, height, points: [] };
	ctx.font = `${style.fontWeight} ${fontSize}px ${style.fontFamily}`;
	ctx.letterSpacing = style.letterSpacing;
	ctx.textAlign = "center";
	const text = word.textContent || "";
	const metrics = ctx.measureText(text);
	const baseline =
		(metrics.fontBoundingBoxAscent - metrics.fontBoundingBoxDescent) / 2 ||
		fontSize * 0.35;
	ctx.fillText(text, width / 2, height / 2 + baseline, width);

	const pixels = ctx.getImageData(0, 0, width, height).data;
	const points = [];
	const stride = Math.max(2, Math.round(fontSize / 55));
	for (let y = 0; y < height; y += stride) {
		for (let x = 0; x < width; x += stride) {
			if (pixels[(y * width + x) * 4 + 3] < 90) continue;
			points.push({
				x: x + Math.random() * stride,
				y: y + Math.random() * stride,
				ratio: x / width,
				size: stride * (0.3 + Math.random() * 0.6),
				wind: 0.3 + Math.random() * 1.3,
				lift: 0.45 - Math.random() * 1.45,
				phase: ((x + y) / fontSize) * 9 + Math.random() * 1.7,
			});
		}
	}
	return { width, height, points };
}

export function mountVaporType(host: HTMLElement): (() => void) | undefined {
	const button = host.querySelector("button");
	const canvas = host.querySelector("canvas");
	const ctx = canvas?.getContext("2d");
	if (!button || !canvas || !ctx) return;
	return animateWords(host, button, canvas, ctx);
}

function animateWords(
	host: HTMLElement,
	button: HTMLButtonElement,
	canvas: HTMLCanvasElement,
	ctx: CanvasRenderingContext2D,
) {
	const words = Array.from(button.querySelectorAll("span"));
	const controller = new AbortController();
	const { signal } = controller;
	const motion = matchMedia("(prefers-reduced-motion: reduce)");
	const glyphs = new Map<HTMLSpanElement, ReturnType<typeof sampleWord>>();
	const pointer = { x: 0, y: 0, time: Number.NEGATIVE_INFINITY };
	let width = 0;
	let height = 0;
	let fontSize = 0;
	let index = 0;
	let frame = 0;
	let timer = 0;
	let started: number | undefined;
	let visible = false;
	let hovering = false;

	const active = () => !motion.matches && visible && !document.hidden;
	const next = () => (index + 1) % words.length;

	function glyph(word: HTMLSpanElement) {
		let shape = glyphs.get(word);
		if (!shape) {
			shape = sampleWord(word, fontSize);
			glyphs.set(word, shape);
		}
		return shape;
	}

	function drawWave(word: HTMLSpanElement, progress: number, exiting: boolean) {
		const { width: w, height: h, points } = glyph(word);
		const edge = progress * 1.16 - 0.08;
		const direction = exiting ? 1 : -1;
		const cut = edge * 100;
		word.style.maskImage = exiting
			? `linear-gradient(90deg, transparent ${cut - 8}%, black ${cut + 8}%)`
			: `linear-gradient(90deg, black ${cut - 8}%, transparent ${cut + 8}%)`;

		const opacity = Math.min(1, (exiting ? 1 - progress : progress) * 6);
		for (const p of points) {
			const t = ((edge - p.ratio) * direction + 0.08) / 0.45;
			if (t <= 0 || t >= 1) continue;
			const drift = t * t * fontSize;
			const curl = p.phase + t * 6;
			const dx = (p.wind + Math.cos(curl) * 0.25) * drift * direction;
			const dy = (p.lift + Math.sin(curl) * 0.33) * drift;
			ctx.globalAlpha = Math.sin(t * Math.PI) * opacity;
			ctx.fillRect(
				(width - w) / 2 + p.x + dx,
				(height - h) / 2 + p.y + dy,
				p.size,
				p.size,
			);
		}
	}

	function drawBreeze(strength: number) {
		const word = words[index];
		const { width: w, height: h, points } = glyph(word);
		const x = pointer.x - (width - w) / 2;
		const y = pointer.y - (height - h) / 2;
		const radius = fontSize * 0.48 * strength;
		word.style.maskImage = `radial-gradient(circle ${radius}px at ${x}px ${y}px, transparent 20%, black)`;
		for (const p of points) {
			const dx = p.x - x;
			const dy = p.y - y;
			const amount = 1 - (dx * dx + dy * dy) / (radius * radius);
			if (amount <= 0) continue;
			const drift = amount * radius;
			ctx.globalAlpha = amount * strength;
			ctx.fillRect(
				pointer.x + dx * (1 + amount) + drift * (p.wind - 0.9),
				pointer.y + dy * (1 + amount) + drift * p.lift,
				p.size,
				p.size,
			);
		}
	}

	function schedule() {
		window.clearTimeout(timer);
		if (
			active() &&
			!hovering &&
			!button.matches(":focus-visible") &&
			started === undefined
		)
			timer = window.setTimeout(advance, hold);
	}

	function settle(at: number) {
		cancelAnimationFrame(frame);
		frame = 0;
		started = undefined;
		pointer.time = Number.NEGATIVE_INFINITY;
		index = at;
		ctx.clearRect(0, 0, width, height);
		words.forEach((word, i) => {
			word.hidden = i !== index;
			word.style.removeProperty("mask-image");
		});
		const label = words[index].textContent || "";
		const action =
			words[next()].textContent === label ? "重播文字特效" : "切换至下一个词";
		button.setAttribute(
			"aria-label",
			motion.matches ? label : `${label}，${action}`,
		);
		schedule();
	}

	function draw(now: number) {
		frame = 0;
		ctx.clearRect(0, 0, width, height);
		if (started !== undefined) {
			const elapsed = Math.max(0, now - started);
			if (elapsed >= duration) return settle(next());
			drawWave(words[index], Math.min(elapsed / dissolve, 1), true);
			drawWave(
				words[next()],
				Math.max((elapsed - arrival) / condense, 0),
				false,
			);
		} else {
			const strength = 1 - Math.max(0, now - pointer.time) / 720;
			if (strength <= 0) {
				words[index].style.removeProperty("mask-image");
				return;
			}
			drawBreeze(strength);
		}
		frame = requestAnimationFrame(draw);
	}

	function advance() {
		if (!active()) return;
		if (started !== undefined) return settle(next());
		window.clearTimeout(timer);
		cancelAnimationFrame(frame);
		started = performance.now();
		words[next()].hidden = false;
		draw(started);
	}

	function refresh() {
		button.disabled = motion.matches;
		if (active()) {
			width = canvas.clientWidth;
			height = canvas.clientHeight;
			fontSize = Number.parseFloat(getComputedStyle(button).fontSize);
			const scale = Math.min(window.devicePixelRatio, 2);
			canvas.width = Math.round(width * scale);
			canvas.height = Math.round(height * scale);
			ctx.setTransform(scale, 0, 0, scale, 0, 0);
			ctx.fillStyle =
				getComputedStyle(host).getPropertyValue("--vapor-color").trim() ||
				vapor;
			glyphs.clear();
		}
		settle(motion.matches ? 0 : index);
	}

	const view = new IntersectionObserver(([entry]) => {
		visible = entry.isIntersecting;
		refresh();
	});
	view.observe(host);
	const bounds = new ResizeObserver(refresh);
	bounds.observe(canvas);
	document.addEventListener("visibilitychange", refresh, { signal });
	motion.addEventListener("change", refresh, { signal });
	button.addEventListener("click", advance, { signal });
	button.addEventListener("focus", schedule, { signal });
	button.addEventListener("blur", schedule, { signal });
	button.addEventListener(
		"pointerenter",
		(event) => {
			hovering = event.pointerType === "mouse";
			schedule();
		},
		{ signal },
	);
	button.addEventListener(
		"pointerleave",
		() => {
			hovering = false;
			schedule();
		},
		{ signal },
	);
	button.addEventListener(
		"pointermove",
		(event) => {
			if (!hovering || !active() || started !== undefined) return;
			const rect = canvas.getBoundingClientRect();
			pointer.x = event.clientX - rect.left;
			pointer.y = event.clientY - rect.top;
			pointer.time = performance.now();
			if (!frame) frame = requestAnimationFrame(draw);
		},
		{ signal },
	);

	return () => {
		controller.abort();
		window.clearTimeout(timer);
		cancelAnimationFrame(frame);
		bounds.disconnect();
		view.disconnect();
	};
}
